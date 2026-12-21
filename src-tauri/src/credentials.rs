//! Where the sign-in is remembered: Credential Manager on Windows, and a file only
//! the current user can read elsewhere.

#[cfg(windows)]
mod store {
    use std::{ffi::OsStr, os::windows::ffi::OsStrExt, ptr, slice};
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value).encode_wide().chain(Some(0)).collect()
    }

    pub fn load(name: &str) -> Option<String> {
        let target = wide(name);
        let mut credential: *mut CREDENTIALW = ptr::null_mut();
        // SAFETY: `target` is NUL-terminated and outlives the call. On success the
        // system returns a valid credential, which is copied before being freed.
        unsafe {
            if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) == 0 {
                return None;
            }
            let size = (*credential).CredentialBlobSize as usize;
            let value = if size == 0 {
                None
            } else {
                let blob = slice::from_raw_parts((*credential).CredentialBlob, size);
                String::from_utf8(blob.to_vec()).ok()
            };
            CredFree(credential.cast());
            value
        }
    }

    pub fn store(name: &str, value: &str) -> Result<(), String> {
        let mut target = wide(name);
        let mut blob = value.as_bytes().to_vec();
        // SAFETY: every field of CREDENTIALW accepts zero.
        let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
        credential.Type = CRED_TYPE_GENERIC;
        credential.TargetName = target.as_mut_ptr();
        credential.CredentialBlobSize = blob.len() as u32;
        credential.CredentialBlob = blob.as_mut_ptr();
        credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
        // SAFETY: the pointers above stay valid for the whole call.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }

    pub fn clear(name: &str) {
        let target = wide(name);
        // SAFETY: `target` is NUL-terminated and outlives the call.
        unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
    }
}

#[cfg(not(windows))]
mod store {
    use std::{fs, io::Write, os::unix::fs::OpenOptionsExt, path::PathBuf};

    fn path(name: &str) -> PathBuf {
        crate::local_data_dir().join(name)
    }

    pub fn load(name: &str) -> Option<String> {
        fs::read_to_string(path(name)).ok()
    }

    pub fn store(name: &str, value: &str) -> Result<(), String> {
        let file = path(name);
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(crate::local_data_dir())?;
            let temporary = file.with_extension("tmp");
            let _ = fs::remove_file(&temporary);
            // Created with its final permissions, so it is never readable by others.
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&temporary)?
                .write_all(value.as_bytes())?;
            fs::rename(&temporary, &file)
        };
        write().map_err(|error| error.to_string())
    }

    pub fn clear(name: &str) {
        let _ = fs::remove_file(path(name));
    }
}

#[cfg(windows)]
const NAME: &str = "UNCHARTABLE/account";
#[cfg(not(windows))]
const NAME: &str = "account";

pub fn load() -> Option<String> {
    store::load(NAME).filter(|value| !value.is_empty())
}

pub fn store(token: &str) -> Result<(), String> {
    store::store(NAME, token).map_err(|error| format!("could not remember the sign-in: {error}"))
}

pub fn clear() {
    store::clear(NAME);
}

#[cfg(test)]
mod tests {
    #[test]
    fn round_trips_and_clears() {
        let name = format!("UNCHARTABLE-test-{}", uuid::Uuid::new_v4());
        assert_eq!(super::store::load(&name), None);
        super::store::store(&name, "first").expect("store");
        super::store::store(&name, "second").expect("replace");
        assert_eq!(super::store::load(&name).as_deref(), Some("second"));
        super::store::clear(&name);
        assert_eq!(super::store::load(&name), None);
    }
}
