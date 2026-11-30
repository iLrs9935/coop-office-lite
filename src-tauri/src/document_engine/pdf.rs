use super::{
    path_text,
    protocol::{Error, Result},
    scratch, Engine,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

// Unit-test CI deliberately checks out no editor submodules or production assets.
// Packaged builds must include the real editor engine; no placeholder ships.
#[cfg(not(test))]
const PDF_JS: &[u8] = include_bytes!("../../../src-dist/sdkjs/pdf/src/engine/drawingfile.js");
#[cfg(not(test))]
const PDF_WASM: &[u8] = include_bytes!("../../../src-dist/sdkjs/pdf/src/engine/drawingfile.wasm");
#[cfg(test)]
const PDF_JS: &[u8] = &[];
#[cfg(test)]
const PDF_WASM: &[u8] = &[];

impl Engine {
    pub(super) fn node(&self) -> Result<PathBuf> {
        if let Some(value) = std::env::var_os("COLITE_NODE") {
            let path = PathBuf::from(value);
            let path = path.is_file().then_some(path).ok_or_else(|| {
                Error::new(
                    "DEPENDENCY_UNAVAILABLE",
                    "COLITE_NODE does not name a runtime executable",
                )
            })?;
            return checked_runtime(path);
        }
        let mut candidates = Vec::new();
        if let Ok(resources) = &self.resources {
            candidates.push(resources.join("automation").join(if cfg!(windows) {
                "node.exe"
            } else {
                "node"
            }));
        }
        if let Some(paths) = std::env::var_os("PATH") {
            candidates.extend(
                std::env::split_paths(&paths)
                    .map(|path| path.join(if cfg!(windows) { "node.exe" } else { "node" })),
            );
        }
        #[cfg(target_os = "macos")]
        candidates.extend([
            PathBuf::from("/opt/homebrew/bin/node"),
            PathBuf::from("/usr/local/bin/node"),
        ]);
        let path = candidates
            .into_iter()
            .find(|path| path.is_file())
            .ok_or_else(|| {
                Error::new(
                    "DEPENDENCY_UNAVAILABLE",
                    "PDF operations need Node.js 20+; install Node or set COLITE_NODE",
                )
            })?;
        checked_runtime(path)
    }

    pub(super) fn pdf_assets(&self) -> Result<PathBuf> {
        if PDF_JS.is_empty() || PDF_WASM.is_empty() {
            return Err(Error::new(
                "DEPENDENCY_UNAVAILABLE",
                "Production PDF assets are unavailable in unit-test builds",
            ));
        }
        if let Some(assets) = self.pdf_assets.get() {
            return Ok(assets.path().to_path_buf());
        }
        let assets = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        for (name, bytes) in [
            (
                "pdf-worker.cjs",
                include_bytes!("../../../src/automation/pdf-worker.cjs").as_slice(),
            ),
            ("drawingfile.js", PDF_JS),
            ("drawingfile.wasm", PDF_WASM),
        ] {
            std::fs::write(assets.path().join(name), bytes)?;
        }
        let _ = self.pdf_assets.set(assets);
        Ok(self.pdf_assets.get().unwrap().path().to_path_buf())
    }

    pub(super) fn pdf_job(
        &self,
        operation: &str,
        inputs: &[PathBuf],
        output: Option<&Path>,
        pages: Option<&str>,
    ) -> Result<Value> {
        let assets = self.pdf_assets()?;
        let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        let request = work.path().join("request.json");
        std::fs::write(
            &request,
            serde_json::to_vec(&json!({
                "operation":operation,"inputs":inputs,"output":output,"pages":pages,"engine":assets,
            }))
            .unwrap(),
        )?;
        let mut command = Command::new(self.node()?);
        command
            .arg("--no-warnings")
            .arg(assets.join("pdf-worker.cjs"))
            .arg(&request);
        // Host-level NODE_OPTIONS must not inject code into the worker.
        command.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let result = crate::x2t_task::run_with_time_limit(&mut command, Duration::from_secs(120))
            .map_err(|error| Error::new("ENGINE_ERROR", error.to_string()))?;
        let reply: Value = serde_json::from_slice(&result.stdout).map_err(|_| {
            Error::new(
                "ENGINE_ERROR",
                format!(
                    "PDF worker failed: {}",
                    String::from_utf8_lossy(&result.stderr)
                ),
            )
        })?;
        if !result.status.success() || reply["ok"] != true {
            return Err(Error::new(
                if reply["code"] == "INVALID_ARGUMENT" {
                    "INVALID_ARGUMENT"
                } else {
                    "INVALID_DOCUMENT"
                },
                reply["error"].as_str().unwrap_or("PDF operation failed"),
            ));
        }
        Ok(reply["result"].clone())
    }
}

/// Used in the existing converter path for raster output. All paths are absolute.
pub(super) fn render_page(
    engine: &Engine,
    pdf: &Path,
    output: &Path,
    page: usize,
    width: u32,
    height: u32,
    work: &Path,
) -> Result<()> {
    let binaries = engine
        .resources
        .as_ref()
        .map_err(|error| Error::new("DEPENDENCY_UNAVAILABLE", error))?
        .join("binaries");
    let exe = crate::x2t_task::find_x2t(&binaries, engine.executable_dir.as_deref())
        .map_err(|error| Error::new("DEPENDENCY_UNAVAILABLE", error))?;
    let extra = format!("<m_oThumbnail><format>4</format><aspect>0</aspect><zip>false</zip><width>{width}</width><height>{height}</height><page>{page}</page></m_oThumbnail>");
    super::run_x2t(&exe, &binaries, pdf, output, work, 1029, &extra)
        .map_err(|error| Error::new("ENGINE_ERROR", error))?;
    if !output.is_file() || path_text(output).is_err() {
        return Err(Error::new("ENGINE_ERROR", "Rasterizer produced no image"));
    }
    Ok(())
}

fn checked_runtime(path: PathBuf) -> Result<PathBuf> {
    let mut command = Command::new(&path);
    command
        .arg("--version")
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let output = crate::x2t_task::run_with_time_limit(&mut command, Duration::from_secs(5))
        .map_err(|error| Error::new("DEPENDENCY_UNAVAILABLE", error.to_string()))?;
    let version = String::from_utf8_lossy(&output.stdout);
    let major = version
        .trim()
        .trim_start_matches('v')
        .split('.')
        .next()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(0);
    if !output.status.success() || major < 20 {
        return Err(Error::new(
            "DEPENDENCY_UNAVAILABLE",
            format!(
                "PDF operations require Node.js 20+: {} reported {}",
                path.display(),
                version.trim()
            ),
        ));
    }
    Ok(path)
}
