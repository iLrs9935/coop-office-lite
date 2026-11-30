use super::{
    allfonts, extension, formats, inspect, output, package, pdf,
    protocol::{Error, Request, Result},
    scratch, Engine,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

impl Engine {
    pub fn execute(&mut self, request: Request) -> Result<Value> {
        match request {
            Request::Compile {
                path,
                html,
                targets,
                output,
                output_dir,
                base_dir,
                page,
                overwrite,
            } => self.compile_html(super::compiler::CompileOptions {
                path,
                html,
                targets,
                output,
                output_dir,
                base_dir,
                page,
                overwrite,
            }),
            Request::CompileSpec { target, example } => {
                self.compiler_spec(target.as_deref(), example.as_deref())
            }
            Request::CompilerPreview { html, base_dir } => {
                self.compiler_preview(&html, base_dir.as_deref())
            }
            Request::Info { path, layout } => self.info(&path, layout),
            Request::Extract { path, pages } => self.read(&path, pages.as_deref()),
            Request::Convert {
                input,
                output,
                overwrite,
            } => self.convert_document(&input, &output, overwrite),
            Request::Render {
                path,
                output,
                dpi,
                pages,
            } => self.render(&path, &output, dpi, pages.as_deref()),
            Request::PdfMerge {
                inputs,
                output,
                overwrite,
            } => self.pdf_write("merge", &inputs, &output, None, overwrite),
            Request::PdfExtract {
                path,
                output,
                pages,
                overwrite,
            } => self.pdf_write("extract", &[path], &output, Some(&pages), overwrite),
            Request::FontsList {} => self.fonts_list(),
            Request::PdfObjects { path, pages } => {
                let info = self.checked(&path)?;
                if info.kind != "pdf" {
                    return Err(Error::new("UNSUPPORTED_FORMAT", "PDF objects require a PDF file"));
                }
                self.pdf_job("objects", &[info.path], None, pages.as_deref())
            }
            Request::FontInspect { path } => self.font_inspect(&path),
            Request::Doctor {} => self.doctor(),
            Request::Capabilities {} => Ok(self.capabilities()),
            Request::Formats {} => Ok(formats()),
        }
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    fn checked(&self, path: &Path) -> Result<super::FileInfo> {
        let info = inspect(path).map_err(|error| Error::new("INPUT_ERROR", error))?;
        Ok(info)
    }

    fn structured(&mut self, path: &Path) -> Result<Value> {
        let info = self.checked(path)?;
        if info.kind == "markdown" {
            let text =
                super::read_text(&info.path).map_err(|error| Error::new("INPUT_ERROR", error))?;
            let blocks = text.lines().enumerate().map(|(index,line)| {
                let level = line.chars().take_while(|ch|*ch=='#').count();
                let heading = (1..=6).contains(&level) && line.as_bytes().get(level)==Some(&b' ');
                json!({"type":if heading {"heading"}else{"paragraph"},"heading_level":if heading {Some(level)}else{None},
                    "text":if heading {line[level+1..].to_owned()}else{line.to_owned()},"location":{"line":index+1}})
            }).collect::<Vec<_>>();
            return Ok(
                json!({"text":text,"blocks":blocks,"fonts":{"references":[]},
                "coverage":{"scope":"markdown_source_lines","positions":"one_based_lines"}}),
            );
        }
        let canonical = match info.kind {
            "document" => "docx",
            "spreadsheet" => "xlsx",
            "presentation" => "pptx",
            _ => {
                return Err(Error::new(
                    "UNSUPPORTED_FORMAT",
                    "Use the PDF read operation for PDF files",
                ))
            }
        };
        if [
            "docx", "docm", "dotx", "dotm", "xlsx", "xlsm", "xltx", "xltm", "pptx", "pptm", "ppsm",
            "ppsx", "potx", "potm",
        ]
        .contains(&info.format.as_str())
        {
            return package::extract(&info.path, info.kind);
        }
        let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        let normalized = work.path().join(format!("normalized.{canonical}"));
        self.convert_into(&info.path, &normalized, work.path(), canonical)
            .map_err(|error| Error::new("ENGINE_ERROR", error))?;
        let mut result = package::extract(&normalized, info.kind)?;
        result["coverage"]["normalization"] =
            json!({"from":info.format,"to":canonical,"positions":"normalized_package"});
        Ok(result)
    }

    pub fn info(&mut self, path: &Path, layout: bool) -> Result<Value> {
        let info = self.checked(path)?;
        let mut result = serde_json::to_value(&info).unwrap();
        if info.kind == "pdf" {
            let pdf = self.pdf_job("info", &[info.path], None, None)?;
            result["page_count"] = pdf["page_count"].clone();
            result["page_count_source"] = json!("pdf_page_tree");
            result["properties"] = pdf["properties"].clone();
            result["pages"] = pdf["pages"].clone();
        } else {
            let data = self.structured(&info.path)?;
            result["properties"] = data.get("properties").cloned().unwrap_or(json!({}));
            result["font_references"] = data["fonts"].clone();
            let cached = data["properties"]["Pages"]
                .as_str()
                .and_then(|value| value.parse::<u64>().ok());
            let slides = data["slides"].as_array().map(Vec::len);
            result["page_count"] = json!(cached.or(slides.map(|n| n as u64)));
            result["page_count_source"] = json!(if slides.is_some() {
                "slide_relationships"
            } else if cached.is_some() {
                "cached_document_property"
            } else {
                "unavailable_without_layout"
            });
            if layout && info.kind != "markdown" {
                let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
                let pdf = work.path().join("layout.pdf");
                self.convert_into(&info.path, &pdf, work.path(), "pdf")
                    .map_err(|error| Error::new("ENGINE_ERROR", error))?;
                let layout = self.pdf_job("info", &[pdf], None, None)?;
                result["page_count"] = layout["page_count"].clone();
                result["page_count_source"] = json!("x2t_layout");
                result["pages"] = layout["pages"].clone();
            }
        }
        Ok(result)
    }

    pub fn read(&mut self, path: &Path, selection: Option<&str>) -> Result<Value> {
        let info = self.checked(path)?;
        let mut result = if info.kind == "pdf" {
            let mut data = self.pdf_job("read", &[info.path.clone()], None, selection)?;
            let mut text = Vec::new();
            if let Some(pages) = data["pages"].as_array_mut() {
                for page in pages {
                    let fragments = page
                        .as_object_mut()
                        .unwrap()
                        .remove("xml_fragments")
                        .unwrap_or(json!([]));
                    let mut paragraphs = Vec::new();
                    for fragment in fragments.as_array().unwrap() {
                        let fragment = fragment.as_str().ok_or_else(|| {
                            Error::new("ENGINE_ERROR", "Invalid PDF text fragment")
                        })?;
                        paragraphs.push(package::xml_text(fragment)?);
                    }
                    let content = paragraphs.join("\n");
                    page["text"] = json!(content);
                    text.push(content);
                }
            }
            data["text"] = json!(text.join("\n"));
            data["coverage"] = json!({"scope":"pdf_text_and_outline","ocr_performed":false,
                "warnings":["Scanned image content requires OCR. PDF reading order is engine-derived."]});
            data
        } else {
            if selection.is_some() {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Page selection is available for PDF extraction",
                ));
            }
            self.structured(&info.path)?
        };
        result["source"] = serde_json::to_value(info).unwrap();
        Ok(result)
    }

    pub fn convert_document(
        &mut self,
        input: &Path,
        target: &Path,
        overwrite: bool,
    ) -> Result<Value> {
        let info = self.checked(input)?;
        let target = output::destination(target, overwrite)?;
        let ext = extension(&target)
            .ok_or_else(|| Error::new("INVALID_ARGUMENT", "Output requires an extension"))?;
        let allowed = match info.kind {
            "document" => super::DOCUMENT_OUTPUTS,
            "spreadsheet" => super::SPREADSHEET_OUTPUTS,
            "presentation" => super::PRESENTATION_OUTPUTS,
            _ => &[],
        };
        if ext != "pdf" && !allowed.contains(&ext.as_str()) || allowed.is_empty() {
            return Err(Error::new(
                "UNSUPPORTED_FORMAT",
                "Output must be PDF or a format in the input Office family",
            ));
        }
        let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        let staged = work.path().join(format!("result.{ext}"));
        self.convert_into(&info.path, &staged, work.path(), &ext)
            .map_err(|error| Error::new("ENGINE_ERROR", error))?;
        output::publish(&staged, &target, overwrite)?;
        Ok(serde_json::to_value(
            inspect(&target).map_err(|error| Error::new("OUTPUT_ERROR", error))?,
        )
        .unwrap())
    }

    fn pdf_write(
        &mut self,
        operation: &str,
        inputs: &[PathBuf],
        target: &Path,
        selection: Option<&str>,
        overwrite: bool,
    ) -> Result<Value> {
        if inputs.is_empty() || operation == "merge" && inputs.len() < 2 {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "PDF merge requires at least two inputs",
            ));
        }
        let inputs = inputs
            .iter()
            .map(|input| {
                let info = self.checked(input)?;
                if info.kind != "pdf" {
                    return Err(Error::new(
                        "UNSUPPORTED_FORMAT",
                        "PDF operations require PDF inputs",
                    ));
                }
                Ok(info.path)
            })
            .collect::<Result<Vec<_>>>()?;
        let target = output::destination(target, overwrite)?;
        if extension(&target).as_deref() != Some("pdf") {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "PDF output requires a .pdf extension",
            ));
        }
        if let Some(selection) = selection {
            let metadata = self.pdf_job("info", &inputs, None, None)?;
            super::protocol::pages(
                Some(selection),
                metadata["page_count"].as_u64().unwrap_or(0) as usize,
            )?;
        }
        let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        let staged = work.path().join("result.pdf");
        let response = self.pdf_job(operation, &inputs, Some(&staged), selection)?;
        output::publish(&staged, &target, overwrite)?;
        Ok(
            json!({"path":target,"page_count":response["pages"].as_array().map(Vec::len),"size_bytes":std::fs::metadata(&target)?.len()}),
        )
    }

    fn render(
        &mut self,
        path: &Path,
        target: &Path,
        dpi: u32,
        selection: Option<&str>,
    ) -> Result<Value> {
        if !(36..=600).contains(&dpi) {
            return Err(Error::new(
                "INVALID_ARGUMENT",
                "DPI must be between 36 and 600",
            ));
        }
        let target = output::destination(target, false)?;
        let info = self.checked(path)?;
        let work = scratch().map_err(|error| Error::new("IO_ERROR", error))?;
        let input = if info.kind == "pdf" {
            info.path.clone()
        } else {
            if info.kind == "markdown" {
                return Err(Error::new(
                    "UNSUPPORTED_FORMAT",
                    "Markdown rendering is outside the Office/PDF renderer",
                ));
            }
            let pdf = work.path().join("input.pdf");
            self.convert_into(&info.path, &pdf, work.path(), "pdf")
                .map_err(|error| Error::new("ENGINE_ERROR", error))?;
            pdf
        };
        let metadata = self.pdf_job("info", &[input.clone()], None, None)?;
        let pages = metadata["pages"]
            .as_array()
            .ok_or_else(|| Error::new("ENGINE_ERROR", "Missing PDF page sizes"))?;
        let selected = super::protocol::pages(selection, pages.len())?;
        let stage = tempfile::Builder::new()
            .prefix(".colite-render-")
            .tempdir_in(target.parent().unwrap())?;
        let mut images = Vec::new();
        for page in selected {
            let width =
                (pages[page]["width_points"].as_f64().unwrap_or(0.0) * dpi as f64 / 72.0).round();
            let height =
                (pages[page]["height_points"].as_f64().unwrap_or(0.0) * dpi as f64 / 72.0).round();
            let rotation = pages[page]["rotation"].as_i64().unwrap_or(0);
            let (width, height) = if rotation.rem_euclid(180) == 90 {
                (height, width)
            } else {
                (width, height)
            };
            if width < 1.0 || height < 1.0 || width * height > 64_000_000.0 {
                return Err(Error::new(
                    "INVALID_ARGUMENT",
                    "Rendered page would exceed 64 million pixels",
                ));
            }
            let name = format!("page-{:04}.png", page + 1);
            let image = stage.path().join(&name);
            pdf::render_page(
                self,
                &input,
                &image,
                page,
                width as u32,
                height as u32,
                work.path(),
            )?;
            let dimensions = image::image_dimensions(&image)
                .map_err(|error| Error::new("ENGINE_ERROR", error.to_string()))?;
            if dimensions != (width as u32, height as u32) {
                return Err(Error::new(
                    "ENGINE_ERROR",
                    "Rasterizer dimensions do not match the requested DPI",
                ));
            }
            images.push(json!({"page":page+1,"path":target.join(name),"width":dimensions.0,"height":dimensions.1,"dpi":dpi,"format":"png"}));
        }
        publish_directory(stage.path(), &target)?;
        Ok(json!({"directory":target,"images":images,"source":info.path}))
    }

    pub(super) fn fonts_list(&mut self) -> Result<Value> {
        let binaries = self
            .resources
            .as_ref()
            .map_err(|error| Error::new("DEPENDENCY_UNAVAILABLE", error))?
            .join("binaries");
        let fonts = self
            .font_dir(&binaries)
            .map_err(|error| Error::new("ENGINE_ERROR", error))?;
        let list = allfonts::parse(&std::fs::read_to_string(fonts.join("AllFonts.js"))?)
            .map_err(|error| Error::new("ENGINE_ERROR", error))?;
        let families = list
            .infos
            .iter()
            .map(|font| {
                let faces = font
                    .faces
                    .iter()
                    .filter_map(|index| list.files.get(*index as usize))
                    .cloned()
                    .collect::<Vec<_>>();
                json!({"family":font.name,"files":faces})
            })
            .collect::<Vec<_>>();
        Ok(
            json!({"families":families,"family_count":list.infos.len(),"file_count":list.files.len(),"source":"x2t_font_scan"}),
        )
    }

    fn font_inspect(&mut self, path: &Path) -> Result<Value> {
        let data = self.structured(path)?;
        let mut references = data["fonts"].clone();
        let installed = self.fonts_list()?;
        let families = installed["families"].as_array().unwrap();
        let names = families
            .iter()
            .map(|font| font["family"].as_str().unwrap_or("").to_lowercase())
            .collect::<std::collections::BTreeSet<_>>();
        let mut missing = Vec::new();
        if let Some(fonts) = references["references"].as_array_mut() {
            for font in fonts {
                let family = font["family"].as_str().unwrap_or("");
                let available = names.contains(&family.to_lowercase());
                if !available {
                    missing.push(family.to_owned());
                }
                font["installed"] = json!(available);
            }
        } else {
            references = json!({"references":[],"scope":"no_font_references","actual_substitutions":Value::Null,"glyph_coverage":Value::Null});
        }
        references["missing_families"] = json!(missing);
        references["warnings"] = json!(["Style references may include unused styles. Actual substitution and glyph coverage are not measured."]);
        Ok(references)
    }

    pub fn capabilities(&self) -> Value {
        let converter = self.resources.as_ref().ok().and_then(|root| {
            crate::x2t_task::find_x2t(&root.join("binaries"), self.executable_dir.as_deref()).ok()
        });
        let pdf = self.node().is_ok() && self.pdf_assets().is_ok();
        json!({
            "schema_version":1,"version":self.version,"headless":true,
            "operations":{
                "compile":self.compiler_status(),"compile_spec":{"available":true,"version":"1.0.0"},
                "info":{"available":true,"formats":["office","pdf","markdown"],"pdf_runtime_required_for":["pdf","layout_page_count"]},
                "extract":{"available":true,"formats":["office","pdf","markdown"],"pdf_runtime_required_for":["pdf"],"legacy_formats_require_converter":true},
                "convert":{"available":converter.is_some(),"formats":formats()},
                "render":{"available":converter.is_some()&&pdf,"formats":["office","pdf"],"output":"png","dpi":[36,600]},
                "pdf_merge":{"available":pdf},"pdf_extract":{"available":pdf},
                "pdf_objects":{"available":pdf,"read_only":true,"units":"mm","ids":"document_sha256_page_scan_index"},
                "fonts_list":{"available":converter.is_some()},"font_inspect":{"available":converter.is_some(),"formats":["office","markdown"],"actual_substitutions":false},
                "batch":{"available":true,"mode":"sequential_json_requests"}
            },
            "dependencies":{"x2t":converter,"node":self.node().ok(),"pdf_assets":self.pdf_assets().ok()},
            "limits":{"pdf_worker_timeout_seconds":120,"conversion_timeout_seconds":1800,"font_scan_timeout_seconds":600,
                "xml_part_bytes":33554432,"render_pixels_per_page":64000000},
            "overwrite":{"files":"explicit_atomic_replace","render_directory":"new_directory_only"}
        })
    }

    fn doctor(&mut self) -> Result<Value> {
        let mut checks = Vec::new();
        let capabilities = self.capabilities();
        let converter = capabilities["dependencies"]["x2t"].as_str();
        checks.push(json!({"name":"x2t","ok":converter.is_some(),"path":converter}));
        let runtime = self.node().and_then(|node| {
            let mut command = std::process::Command::new(&node);
            command.arg("--version").env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
            let output = crate::x2t_task::run_with_time_limit(&mut command,std::time::Duration::from_secs(5)).map_err(|error|Error::new("DEPENDENCY_UNAVAILABLE",error.to_string()))?;
            let version=String::from_utf8_lossy(&output.stdout).trim().to_owned();
            let major=version.trim_start_matches('v').split('.').next().and_then(|v|v.parse::<u32>().ok()).unwrap_or(0);
            Ok(json!({"name":"pdf_runtime","ok":output.status.success()&&major>=20,"version":version,"path":node}))
        });
        checks.push(
            runtime.unwrap_or_else(|error| json!({"name":"pdf_runtime","ok":false,"error":error})),
        );
        checks.push(match self.pdf_job("probe", &[], None, None) {
            Ok(result) => json!({"name":"pdf_engine","ok":result["ready"] == true}),
            Err(error) => json!({"name":"pdf_engine","ok":false,"error":error}),
        });
        let editors = self
            .resources
            .as_ref()
            .ok()
            .map(|root| root.join("editors"));
        let required = [
            "sdkjs/word/sdk-all-min.js",
            "sdkjs/word/sdk-all.js",
            "sdkjs/cell/sdk-all-min.js",
            "sdkjs/cell/sdk-all.js",
            "sdkjs/slide/sdk-all-min.js",
            "sdkjs/slide/sdk-all.js",
            "sdkjs/common/Native/native.js",
            "sdkjs/common/libfont/engine/fonts_native.js",
        ];
        let missing = required
            .iter()
            .filter(|relative| {
                !editors
                    .as_ref()
                    .is_some_and(|root| root.join(relative).is_file())
            })
            .copied()
            .collect::<Vec<_>>();
        checks.push(json!({"name":"layout_resources","ok":missing.is_empty(),"missing":missing}));
        let fonts = self.fonts_list();
        checks.push(match fonts {
            Ok(fonts) => json!({"name":"font_scan","ok":true,"family_count":fonts["family_count"]}),
            Err(error) => json!({"name":"font_scan","ok":false,"error":error}),
        });
        checks
            .push(json!({"name":"html_compiler","ok":self.node().is_ok(),"spec_version":"1.0.0"}));
        #[cfg(target_os = "macos")]
        checks.push({
            let helper = self.compiler_helper();
            let ok = helper.as_ref().is_some_and(|p| {
                let mut command = std::process::Command::new(p);
                command.arg("--probe");
                crate::x2t_task::run_with_time_limit(
                    &mut command,
                    std::time::Duration::from_secs(5),
                )
                .ok()
                .is_some_and(|r| {
                    r.status.success()
                        && serde_json::from_slice::<Value>(&r.stdout)
                            .ok()
                            .is_some_and(|v| v["ok"] == true)
                })
            });
            json!({"name":"html_layout","ok":ok,"path":helper})
        });
        let ok = checks.iter().all(|check| check["ok"] == true);
        Ok(json!({"healthy":ok,"checks":checks,"capabilities":capabilities}))
    }
}

fn publish_directory(stage: &Path, target: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let source = std::ffi::CString::new(stage.as_os_str().as_bytes()).unwrap();
        let destination = std::ffi::CString::new(target.as_os_str().as_bytes()).unwrap();
        let result =
            unsafe { libc::renamex_np(source.as_ptr(), destination.as_ptr(), libc::RENAME_EXCL) };
        if result != 0 {
            return Err(Error::new(
                "OUTPUT_CONFLICT",
                std::io::Error::last_os_error().to_string(),
            ));
        }
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::ffi::OsStrExt;
        let source = std::ffi::CString::new(stage.as_os_str().as_bytes()).unwrap();
        let destination = std::ffi::CString::new(target.as_os_str().as_bytes()).unwrap();
        let result = unsafe {
            libc::renameat2(
                libc::AT_FDCWD,
                source.as_ptr(),
                libc::AT_FDCWD,
                destination.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        if result != 0 {
            return Err(Error::new(
                "OUTPUT_CONFLICT",
                std::io::Error::last_os_error().to_string(),
            ));
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    std::fs::rename(stage, target)
        .map_err(|error| Error::new("OUTPUT_CONFLICT", error.to_string()))?;
    Ok(())
}
