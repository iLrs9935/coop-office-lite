use super::protocol::{Error, Result};
use std::fs;
use std::path::{Path, PathBuf};

pub fn destination(output: &Path, overwrite: bool) -> Result<PathBuf> {
    let name = output
        .file_name()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| Error::new("INVALID_ARGUMENT", "Output needs a file name"))?;
    let folder = output
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let folder =
        fs::canonicalize(folder).map_err(|error| Error::new("OUTPUT_ERROR", error.to_string()))?;
    let target = folder.join(name);
    if let Ok(metadata) = target.symlink_metadata() {
        if metadata.file_type().is_symlink() || !metadata.is_file() || !overwrite {
            return Err(Error::new(
                "OUTPUT_CONFLICT",
                format!("Output already exists: {}", target.display()),
            ));
        }
    }
    Ok(target)
}

pub fn publish(source: &Path, target: &Path, overwrite: bool) -> Result<()> {
    let mut stage = tempfile::NamedTempFile::new_in(target.parent().unwrap())
        .map_err(|error| Error::new("OUTPUT_ERROR", error.to_string()))?;
    let mut input =
        fs::File::open(source).map_err(|error| Error::new("ENGINE_ERROR", error.to_string()))?;
    std::io::copy(&mut input, &mut stage)
        .map_err(|error| Error::new("OUTPUT_ERROR", error.to_string()))?;
    stage
        .as_file()
        .sync_all()
        .map_err(|error| Error::new("OUTPUT_ERROR", error.to_string()))?;
    let result = if overwrite {
        stage.persist(target)
    } else {
        stage.persist_noclobber(target)
    };
    result.map_err(|error| {
        Error::new(
            if error.error.kind() == std::io::ErrorKind::AlreadyExists {
                "OUTPUT_CONFLICT"
            } else {
                "OUTPUT_ERROR"
            },
            error.error.to_string(),
        )
    })?;
    Ok(())
}
