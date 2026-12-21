//! Signing in with Discord and the parts of the site that belong to an account.
//!
//! The browser does the sign-in (OAuth with PKCE) and hands a one-time code to a
//! listener on 127.0.0.1. Tokens stay in this process; only the refresh token is
//! stored, through [`crate::credentials`]. The webview never sees either of them.

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    sync::OnceLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{Mutex, Notify},
};
use url::Url;
use uuid::Uuid;

use crate::{
    API_ORIGIN, credentials, describe_network_error, fetch_api_json, http_client, open_url,
    validate_chart_id,
};

const AUTH_ORIGIN: &str = "https://atsjfthstgwonolhvszd.supabase.co";
/// Public client key, the same one every visitor of the site receives. Access is
/// decided by the signed-in user's token and the database's row policies.
const AUTH_PUBLIC_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF0c2pmdGhzdGd3b25vbGh2c3pkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc1NzgxODUsImV4cCI6MjA5MzE1NDE4NX0.dlXy2LeezSsi30dKRsfVphCoBwO3U8EAYFKDZgMSziw";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const SAVE_BATCH: usize = 100;
const MAX_SAVED_CHARTS: usize = 5_000;
const SIGNED_OUT: &str = "sign in first";

#[derive(Default)]
pub struct AccountRuntime {
    session: Mutex<SessionState>,
    cancel_sign_in: Notify,
}

#[derive(Default)]
struct SessionState {
    current: Option<Session>,
    /// Whether the stored sign-in was already looked up in this run.
    restored: bool,
}

#[derive(Clone)]
struct Session {
    access_token: String,
    expires_at: Instant,
    refresh_token: String,
    user_id: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: String,
    user: AuthUser,
}

#[derive(Deserialize)]
struct AuthUser {
    id: String,
    #[serde(default)]
    user_metadata: serde_json::Value,
}

#[derive(Deserialize, Serialize)]
struct SavedChart {
    chart_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReport {
    saved: Vec<String>,
    /// Charts the site no longer offers. Anything in neither list can be retried.
    unavailable: Vec<String>,
}

enum TokenError {
    /// The server refused the credentials: the person has to sign in again.
    Rejected,
    Unavailable(String),
}

impl From<TokenResponse> for Session {
    fn from(token: TokenResponse) -> Self {
        Self {
            access_token: token.access_token,
            expires_at: Instant::now() + Duration::from_secs(token.expires_in),
            refresh_token: token.refresh_token,
            user_id: token.user.id,
        }
    }
}

fn code_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn random_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

async fn request_token(grant: &str, body: serde_json::Value) -> Result<TokenResponse, TokenError> {
    let unavailable = TokenError::Unavailable;
    let response = http_client()
        .map_err(unavailable)?
        .post(format!("{AUTH_ORIGIN}/auth/v1/token?grant_type={grant}"))
        .header("apikey", AUTH_PUBLIC_KEY)
        .timeout(REQUEST_TIMEOUT)
        .json(&body)
        .send()
        .await
        .map_err(|error| unavailable(describe_network_error(&error)))?;
    let status = response.status();
    if status.is_client_error() && status.as_u16() != 429 {
        return Err(TokenError::Rejected);
    }
    if !status.is_success() {
        return Err(unavailable(format!(
            "the sign-in service returned {status}"
        )));
    }
    response
        .json()
        .await
        .map_err(|error| unavailable(describe_network_error(&error)))
}

/// Returns a session whose access token is valid for at least another minute.
/// The lock is held while refreshing because a refresh token works only once.
async fn current_session(runtime: &AccountRuntime, renew: bool) -> Result<Session, String> {
    let mut state = runtime.session.lock().await;
    let refresh_token = match &state.current {
        Some(session)
            if !renew && session.expires_at > Instant::now() + Duration::from_secs(60) =>
        {
            return Ok(session.clone());
        }
        Some(session) => session.refresh_token.clone(),
        None if state.restored => return Err(SIGNED_OUT.to_string()),
        None => match credentials::load() {
            Some(token) => token,
            None => {
                state.restored = true;
                return Err(SIGNED_OUT.to_string());
            }
        },
    };

    let body = serde_json::json!({ "refresh_token": refresh_token });
    match request_token("refresh_token", body).await {
        Ok(token) => {
            let session = Session::from(token);
            credentials::store(&session.refresh_token)?;
            state.restored = true;
            state.current = Some(session.clone());
            Ok(session)
        }
        Err(TokenError::Rejected) => {
            credentials::clear();
            state.restored = true;
            state.current = None;
            Err(SIGNED_OUT.to_string())
        }
        Err(TokenError::Unavailable(reason)) => Err(reason),
    }
}

async fn send_as_user(
    runtime: &AccountRuntime,
    build: impl Fn(&reqwest::Client, &Session) -> reqwest::RequestBuilder,
) -> Result<reqwest::Response, String> {
    let client = http_client()?;
    for renew in [false, true] {
        let session = current_session(runtime, renew).await?;
        let response = build(client, &session)
            .bearer_auth(&session.access_token)
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await
            .map_err(|error| describe_network_error(&error))?;
        if response.status().as_u16() != 401 {
            return Ok(response);
        }
    }
    Err(SIGNED_OUT.to_string())
}

async fn api_as_user(
    runtime: &AccountRuntime,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let response = send_as_user(runtime, |client, _| {
        let request = client.request(method.clone(), format!("{API_ORIGIN}{path}"));
        match &body {
            Some(body) => request.json(body),
            None => request,
        }
    })
    .await?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("UNCHARTABLE returned HTTP {status}"));
    }
    response
        .json()
        .await
        .map_err(|error| describe_network_error(&error))
}

/// Reads the request line of the browser's redirect. `None` means the request was
/// for something else (a favicon, another program probing the port).
fn parse_redirect(request: &str, expected_path: &str) -> Option<Result<String, String>> {
    let mut parts = request.lines().next()?.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let url = Url::parse("http://127.0.0.1")
        .ok()?
        .join(parts.next()?)
        .ok()?;
    if url.path() != expected_path {
        return None;
    }
    let value = |name: &str| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    };
    match value("code") {
        Some(code) if !code.is_empty() => Some(Ok(code)),
        _ => Some(Err(match value("error").as_deref() {
            Some("access_denied") => "sign-in cancelled".to_string(),
            _ => "discord sign-in did not finish".to_string(),
        })),
    }
}

async fn read_request_head(stream: &mut TcpStream) -> Option<String> {
    let mut head = Vec::with_capacity(2048);
    let mut chunk = [0_u8; 1024];
    while head.len() < 16 * 1024 {
        let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut chunk))
            .await
            .ok()?
            .ok()?;
        if read == 0 {
            break;
        }
        head.extend_from_slice(&chunk[..read]);
        if head.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
    }
    String::from_utf8(head).ok()
}

async fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

fn browser_page(success: bool, portuguese: bool) -> String {
    let (title, text) = match (success, portuguese) {
        (true, true) => (
            "Tudo certo",
            "Pode fechar esta aba e voltar para o UNCHARTABLE.",
        ),
        (true, false) => (
            "You're signed in",
            "You can close this tab and go back to UNCHARTABLE.",
        ),
        (false, true) => (
            "O login não terminou",
            "Volte para o UNCHARTABLE e tente de novo.",
        ),
        (false, false) => (
            "Sign-in did not finish",
            "Go back to UNCHARTABLE and try again.",
        ),
    };
    format!(
        "<!doctype html><html lang=\"{}\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>UNCHARTABLE</title><style>html{{color-scheme:dark}}body{{display:grid;min-height:100vh;margin:0;place-content:center;gap:8px;background:#0c0c0c;color:#ededed;font:16px/1.5 system-ui,sans-serif;text-align:center}}h1{{margin:0;font-size:28px;letter-spacing:-.02em}}p{{margin:0;color:#adadad}}</style><h1>{title}</h1><p>{text}</p></html>",
        if portuguese { "pt-BR" } else { "en" }
    )
}

async fn wait_for_code(
    listener: &TcpListener,
    path: &str,
    portuguese: bool,
) -> Result<String, String> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|error| error.to_string())?;
        let Some(head) = read_request_head(&mut stream).await else {
            continue;
        };
        match parse_redirect(&head, path) {
            Some(result) => {
                respond(
                    &mut stream,
                    "200 OK",
                    &browser_page(result.is_ok(), portuguese),
                )
                .await;
                return result;
            }
            None => respond(&mut stream, "404 Not Found", "").await,
        }
    }
}

/// Opens Discord in the browser and waits until the person finishes, cancels or
/// takes longer than five minutes.
#[tauri::command]
pub async fn account_sign_in(
    app: AppHandle,
    runtime: State<'_, AccountRuntime>,
    language: String,
) -> Result<(), String> {
    // Only one attempt at a time: a second click replaces the first.
    runtime.cancel_sign_in.notify_waiters();

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|error| format!("could not prepare the sign-in: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    // The random path keeps other pages from guessing where the code is delivered.
    let path = format!("/auth/{}", Uuid::new_v4().simple());
    let verifier = random_token();
    let mut url = Url::parse(&format!("{AUTH_ORIGIN}/auth/v1/authorize"))
        .map_err(|error| error.to_string())?;
    url.query_pairs_mut()
        .append_pair("provider", "discord")
        .append_pair("scopes", "identify")
        .append_pair("redirect_to", &format!("http://127.0.0.1:{port}{path}"))
        .append_pair("code_challenge", &code_challenge(&verifier))
        .append_pair("code_challenge_method", "s256");
    open_url(&app, url.as_str())?;

    let code = tokio::select! {
        result = wait_for_code(&listener, &path, language == "pt") => result?,
        () = runtime.cancel_sign_in.notified() => return Err("sign-in cancelled".to_string()),
        () = tokio::time::sleep(SIGN_IN_TIMEOUT) => return Err("the sign-in took too long".to_string()),
    };
    let body = serde_json::json!({ "auth_code": code, "code_verifier": verifier });
    let token = request_token("pkce", body)
        .await
        .map_err(|error| match error {
            TokenError::Rejected => "discord sign-in did not finish".to_string(),
            TokenError::Unavailable(reason) => reason,
        })?;
    let discord = token.user.user_metadata.clone();
    let session = Session::from(token);
    credentials::store(&session.refresh_token)?;
    {
        let mut state = runtime.session.lock().await;
        state.restored = true;
        state.current = Some(session);
    }
    create_profile_if_missing(&runtime, &discord).await;

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(())
}

/// Someone who never used the site has no profile yet; the site creates it from
/// their Discord name. Existing profiles are left as they are.
async fn create_profile_if_missing(runtime: &AccountRuntime, discord: &serde_json::Value) {
    let Ok(own) = api_as_user(runtime, reqwest::Method::GET, "/api/profile", None).await else {
        return;
    };
    let profile = &own["profile"];
    if profile["publicSlug"].is_string() && profile["discordUsername"].is_string() {
        return;
    }
    let text = |keys: &[&str]| keys.iter().find_map(|key| discord[*key].as_str());
    let body = serde_json::json!({
        "discordProfile": {
            "avatarUrl": text(&["avatar_url", "picture"]),
            "discordUserId": text(&["provider_id", "sub"]),
            "displayName": text(&["global_name", "full_name", "name"]),
            "username": text(&["preferred_username", "user_name", "full_name", "name"]),
        },
        "discordProfileSource": "supabase-session",
    });
    let _ = api_as_user(
        runtime,
        reqwest::Method::POST,
        "/api/auth/profile-sync",
        Some(body),
    )
    .await;
}

#[tauri::command]
pub fn account_cancel_sign_in(runtime: State<'_, AccountRuntime>) {
    runtime.cancel_sign_in.notify_waiters();
}

#[tauri::command]
pub async fn account_sign_out(runtime: State<'_, AccountRuntime>) -> Result<(), String> {
    let session = {
        let mut state = runtime.session.lock().await;
        state.restored = true;
        state.current.take()
    };
    credentials::clear();
    if let Some(session) = session {
        // Ends this app's session only; the site stays signed in.
        let _ = http_client()?
            .post(format!("{AUTH_ORIGIN}/auth/v1/logout?scope=local"))
            .header("apikey", AUTH_PUBLIC_KEY)
            .bearer_auth(session.access_token)
            .timeout(Duration::from_secs(8))
            .send()
            .await;
    }
    Ok(())
}

/// The signed-in person's profile with their private lists, or `None` when signed out.
#[tauri::command]
pub async fn account_profile(
    runtime: State<'_, AccountRuntime>,
) -> Result<Option<serde_json::Value>, String> {
    let session = match current_session(&runtime, false).await {
        Ok(session) => session,
        Err(reason) if reason == SIGNED_OUT => return Ok(None),
        Err(reason) => return Err(reason),
    };
    let mut own = api_as_user(&runtime, reqwest::Method::GET, "/api/profile", None).await?;
    own["userId"] = session.user_id.into();
    Ok(Some(own))
}

fn valid_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 64
        && slug
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        && !slug.starts_with('.')
}

/// Any member's public page. When signed in it also says whether you follow them.
#[tauri::command]
pub async fn fetch_profile(
    runtime: State<'_, AccountRuntime>,
    slug: String,
) -> Result<serde_json::Value, String> {
    if !valid_slug(&slug) {
        return Err("invalid profile".to_string());
    }
    let path = format!("/api/profiles/{slug}");
    if current_session(&runtime, false).await.is_ok()
        && let Ok(profile) = api_as_user(&runtime, reqwest::Method::GET, &path, None).await
    {
        return Ok(profile);
    }
    let url = Url::parse(&format!("{API_ORIGIN}{path}")).map_err(|error| error.to_string())?;
    fetch_api_json(url, "profile", 30).await
}

#[tauri::command]
pub async fn follow_profile(
    runtime: State<'_, AccountRuntime>,
    slug: String,
    follow: bool,
) -> Result<serde_json::Value, String> {
    if !valid_slug(&slug) {
        return Err("invalid profile".to_string());
    }
    let method = if follow {
        reqwest::Method::POST
    } else {
        reqwest::Method::DELETE
    };
    api_as_user(
        &runtime,
        method,
        &format!("/api/profiles/{slug}/follow"),
        None,
    )
    .await
}

#[tauri::command]
pub async fn save_chart(
    runtime: State<'_, AccountRuntime>,
    chart_id: String,
    saved: bool,
) -> Result<(), String> {
    validate_chart_id(&chart_id)?;
    let method = if saved {
        reqwest::Method::POST
    } else {
        reqwest::Method::DELETE
    };
    api_as_user(
        &runtime,
        method,
        &format!("/api/charts/{chart_id}/save"),
        None,
    )
    .await
    .map(|_| ())
}

fn saves_url() -> &'static str {
    static URL: OnceLock<String> = OnceLock::new();
    URL.get_or_init(|| format!("{AUTH_ORIGIN}/rest/v1/chart_saves"))
}

/// Every saved chart the site still offers. The profile lists only the latest 200,
/// which is not enough to bring back a large library.
#[tauri::command]
pub async fn list_saved_charts(runtime: State<'_, AccountRuntime>) -> Result<Vec<String>, String> {
    const PAGE: usize = 1_000;
    let mut ids = Vec::new();
    while ids.len() < MAX_SAVED_CHARTS {
        let offset = ids.len().to_string();
        let response = send_as_user(&runtime, |client, session| {
            client
                .get(saves_url())
                .header("apikey", AUTH_PUBLIC_KEY)
                .query(&[
                    ("select", "chart_id,charts!inner()"),
                    ("charts.status", "in.(approved,pre_approved)"),
                    ("user_id", &format!("eq.{}", session.user_id)),
                    ("order", "created_at.desc,chart_id"),
                    ("limit", &PAGE.to_string()),
                    ("offset", &offset),
                ])
        })
        .await?;
        if !response.status().is_success() {
            return Err(format!("UNCHARTABLE returned HTTP {}", response.status()));
        }
        let page: Vec<SavedChart> = response
            .json()
            .await
            .map_err(|error| describe_network_error(&error))?;
        let last = page.len() < PAGE;
        ids.extend(page.into_iter().map(|row| row.chart_id));
        if last {
            break;
        }
    }
    Ok(ids)
}

/// Adds installed charts to the account's saved list. Charts already saved stay
/// untouched; nothing is ever removed here.
#[tauri::command]
pub async fn save_charts(
    runtime: State<'_, AccountRuntime>,
    chart_ids: Vec<String>,
) -> Result<SaveReport, String> {
    let mut seen = HashSet::new();
    let ids: Vec<String> = chart_ids
        .into_iter()
        .filter(|id| validate_chart_id(id).is_ok() && seen.insert(id.clone()))
        .take(MAX_SAVED_CHARTS)
        .collect();
    let mut report = SaveReport {
        saved: Vec::with_capacity(ids.len()),
        unavailable: Vec::new(),
    };
    for batch in ids.chunks(SAVE_BATCH) {
        let response = send_as_user(&runtime, |client, session| {
            let rows: Vec<_> = batch
                .iter()
                .map(|id| serde_json::json!({ "chart_id": id, "user_id": session.user_id }))
                .collect();
            client
                .post(saves_url())
                .query(&[("on_conflict", "user_id,chart_id")])
                .header("apikey", AUTH_PUBLIC_KEY)
                .header("prefer", "resolution=ignore-duplicates,return=minimal")
                .json(&rows)
        })
        .await?;
        if response.status().is_success() {
            report.saved.extend_from_slice(batch);
            continue;
        }
        // Only a rejected row is worth splitting up; an outage affects all of them.
        if !response.status().is_client_error() {
            return Err(format!("UNCHARTABLE returned HTTP {}", response.status()));
        }
        // One chart removed from the site rejects the whole batch: save one by one.
        for id in batch {
            let path = format!("/api/charts/{id}/save");
            let response = send_as_user(&runtime, |client, _| {
                client.post(format!("{API_ORIGIN}{path}"))
            })
            .await?;
            if response.status().is_success() {
                report.saved.push(id.clone());
            } else if response.status().as_u16() == 404 {
                report.unavailable.push(id.clone());
            }
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_challenge_matches_the_pkce_specification() {
        assert_eq!(
            code_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert!((43..=128).contains(&random_token().len()));
        assert_ne!(random_token(), random_token());
    }

    #[test]
    fn redirect_is_accepted_only_on_the_expected_path() {
        let read = |line: &str| parse_redirect(&format!("{line}\r\nHost: x\r\n\r\n"), "/auth/abc");
        assert_eq!(
            read("GET /auth/abc?code=one%2Dtime HTTP/1.1"),
            Some(Ok("one-time".to_string()))
        );
        assert_eq!(
            read("GET /auth/abc?error=access_denied HTTP/1.1"),
            Some(Err("sign-in cancelled".to_string()))
        );
        assert!(matches!(read("GET /auth/abc?code= HTTP/1.1"), Some(Err(_))));
        assert_eq!(read("GET /auth/other?code=x HTTP/1.1"), None);
        assert_eq!(read("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(read("POST /auth/abc?code=x HTTP/1.1"), None);
        assert_eq!(parse_redirect("", "/auth/abc"), None);
    }

    #[tokio::test]
    async fn listener_ignores_other_requests_and_delivers_the_code() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("listener");
        let address = listener.local_addr().expect("address");
        let browser = tokio::spawn(async move {
            let mut answers = Vec::new();
            for path in ["/favicon.ico", "/auth/abc?code=xyz"] {
                let mut stream = TcpStream::connect(address).await.expect("connect");
                let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
                stream.write_all(request.as_bytes()).await.expect("send");
                let mut answer = String::new();
                stream.read_to_string(&mut answer).await.expect("answer");
                answers.push(answer);
            }
            answers
        });
        let code = wait_for_code(&listener, "/auth/abc", true).await;
        assert_eq!(code, Ok("xyz".to_string()));
        let answers = browser.await.expect("browser");
        assert!(answers[0].starts_with("HTTP/1.1 404"));
        assert!(answers[1].contains("Tudo certo"));
        assert!(!answers[1].contains("xyz"));
    }

    #[test]
    fn profile_slugs_cannot_change_the_request_path() {
        assert!(valid_slug("u-1f1c9d92a7"));
        assert!(valid_slug("some_charter.01"));
        for slug in ["", "..", "a/b", "a?b", "a#b", "a%2f", "a b"] {
            assert!(!valid_slug(slug), "{slug}");
        }
    }
}
