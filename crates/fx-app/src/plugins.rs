//! Plugin manifests, the plugins-folder scan and the accepted-plugin registry.
//!
//! v1 contract (plan 2026-12-15): every plugin lives in
//! `<app_config_dir>/plugins/<id>/plugin.json` and declares `id`, `name`,
//! `version`, `entry` and `permissions`. A broken plugin is skipped with a
//! stderr note instead of failing the whole scan. Only accepted plugins —
//! config field `acceptedPlugins: { [id]: { version, entry } }` matching the
//! current manifest — are allowed to call the plugin API later.

use std::path::{Path, PathBuf};
use std::{fs, io};

use fx_core::{FsError, ListOptions, list_dir};
use serde::{Deserialize, Serialize};

use crate::commands::read_preview_bytes;

/// Subfolder of the app config dir that holds the plugin folders.
pub const PLUGINS_DIR_NAME: &str = "plugins";

/// Manifest file name inside a plugin folder.
pub const MANIFEST_FILE: &str = "plugin.json";

/// The only API names a plugin may call; each is gated by the same-named
/// permission in the manifest.
pub const PLUGIN_APIS: [&str; 3] = ["fs.read", "fs.list", "ui.command"];

/// Manifest of one plugin, parsed from `plugin.json`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    /// Folder name and stable identity; must match `[a-z0-9-]+`.
    pub id: String,
    pub name: String,
    pub version: String,
    /// Code file executed in the sandbox, relative to the plugin folder.
    pub entry: String,
    pub permissions: Vec<String>,
}

/// Parses a manifest from its JSON text.
pub fn parse_manifest(json: &str) -> Result<PluginManifest, FsError> {
    serde_json::from_str(json).map_err(|err| FsError::Io(format!("invalid {MANIFEST_FILE}: {err}")))
}

/// Whether `id` matches the manifest contract `[a-z0-9-]+`.
pub fn is_valid_plugin_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// Full manifest validation against the folder it was loaded from.
pub fn validate_manifest(manifest: &PluginManifest, dir: &Path) -> Result<(), FsError> {
    if !is_valid_plugin_id(&manifest.id) {
        return Err(FsError::InvalidName(format!(
            "invalid plugin id: {}",
            manifest.id
        )));
    }
    let dir_name = dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if manifest.id != dir_name {
        return Err(FsError::InvalidName(format!(
            "plugin id {:?} does not match its folder {:?}",
            manifest.id, dir_name
        )));
    }
    if manifest.name.is_empty() || manifest.version.is_empty() {
        return Err(FsError::InvalidName(format!(
            "plugin {} misses name or version",
            manifest.id
        )));
    }
    if manifest.entry.is_empty()
        || Path::new(&manifest.entry).is_absolute()
        || manifest.entry.split(['/', '\\']).any(|part| part == "..")
    {
        return Err(FsError::InvalidName(format!(
            "plugin {} entry must stay inside the plugin folder: {:?}",
            manifest.id, manifest.entry
        )));
    }
    if !dir.join(&manifest.entry).is_file() {
        return Err(FsError::NotFound(format!(
            "plugin entry {} not found",
            manifest.entry
        )));
    }
    for permission in &manifest.permissions {
        if !PLUGIN_APIS.contains(&permission.as_str()) {
            return Err(FsError::InvalidName(format!(
                "unknown permission: {permission}"
            )));
        }
    }
    Ok(())
}

/// Loads and validates `plugin.json` from one plugin folder.
pub fn load_manifest(dir: &Path) -> Result<PluginManifest, FsError> {
    let json = fs::read_to_string(dir.join(MANIFEST_FILE)).map_err(map_manifest_io)?;
    let manifest = parse_manifest(&json)?;
    validate_manifest(&manifest, dir)?;
    Ok(manifest)
}

/// Scans the plugins folder. Broken or foreign entries are skipped with a
/// stderr note; the result is sorted by id for deterministic ordering.
pub fn scan_plugins(plugins_dir: &Path) -> Vec<PluginManifest> {
    let Ok(entries) = fs::read_dir(plugins_dir) else {
        // No plugins folder yet — nothing is installed.
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        match load_manifest(&dir) {
            Ok(manifest) => found.push(manifest),
            Err(err) => eprintln!("fx-app: skipping plugin folder {}: {err}", dir.display()),
        }
    }
    found.sort_by(|a, b| a.id.cmp(&b.id));
    found
}

/// Manifest of `plugin_id` as the scan sees it; `NotFound` when unknown.
pub fn find_manifest(plugins_dir: &Path, plugin_id: &str) -> Result<PluginManifest, FsError> {
    scan_plugins(plugins_dir)
        .into_iter()
        .find(|manifest| manifest.id == plugin_id)
        .ok_or_else(|| FsError::NotFound(format!("plugin not found: {plugin_id}")))
}

/// One accepted record from the config: the manifest facts the user saw.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedEntry {
    pub version: String,
    pub entry: String,
}

/// The `acceptedPlugins` section of the shared config file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AcceptedPlugins {
    inner: std::collections::BTreeMap<String, AcceptedEntry>,
}

impl AcceptedPlugins {
    /// Reads the section out of the shared config JSON. A missing, broken or
    /// malformed section simply means "nothing accepted".
    pub fn from_config(config_json: &str) -> Self {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(config_json) else {
            return Self::default();
        };
        let Some(section) = value.get("acceptedPlugins").and_then(|v| v.as_object()) else {
            return Self::default();
        };
        let mut inner = std::collections::BTreeMap::new();
        for (id, entry) in section {
            if let Ok(entry) = serde_json::from_value::<AcceptedEntry>(entry.clone()) {
                inner.insert(id.clone(), entry);
            }
        }
        Self { inner }
    }

    pub fn get(&self, id: &str) -> Option<&AcceptedEntry> {
        self.inner.get(id)
    }

    /// Whether `manifest` counts as accepted: the config holds the same id
    /// with the same version and entry, so a silently edited manifest re-opens
    /// the acceptance question.
    pub fn accepts(&self, manifest: &PluginManifest) -> bool {
        self.inner.get(&manifest.id)
            == Some(&AcceptedEntry {
                version: manifest.version.clone(),
                entry: manifest.entry.clone(),
            })
    }
}

/// Records `plugin_id` as accepted in the config file, preserving every other
/// field. The plugin must exist and be valid; unknown id is `NotFound`.
pub fn accept_plugin(
    plugins_dir: &Path,
    config_path: &Path,
    plugin_id: &str,
) -> Result<(), FsError> {
    let manifest = find_manifest(plugins_dir, plugin_id)?;

    let raw = match fs::read_to_string(config_path) {
        Ok(json) => json,
        Err(err) if err.kind() == io::ErrorKind::NotFound => "{}".to_owned(),
        Err(err) => {
            return Err(FsError::Io(format!("cannot read config: {err}")));
        }
    };
    let mut config: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|err| FsError::Io(format!("config is broken: {err}")))?;
    let object = config
        .as_object_mut()
        .ok_or_else(|| FsError::Io("config is not a JSON object".to_owned()))?;

    let mut section = object
        .get("acceptedPlugins")
        .and_then(|value| value.as_object())
        .cloned()
        .unwrap_or_default();
    section.insert(
        plugin_id.to_owned(),
        serde_json::to_value(AcceptedEntry {
            version: manifest.version.clone(),
            entry: manifest.entry.clone(),
        })
        .map_err(|err| FsError::Io(err.to_string()))?,
    );
    object.insert(
        "acceptedPlugins".to_owned(),
        serde_json::Value::Object(section),
    );

    fs::write(
        config_path,
        serde_json::to_string_pretty(&config).map_err(|err| FsError::Io(err.to_string()))?,
    )
    .map_err(|err| FsError::Io(format!("cannot write config: {err}")))?;
    Ok(())
}

/// Removes `plugin_id` from the config's `acceptedPlugins`, preserving every
/// other field. The plugin must exist in the scan; unknown id is `NotFound`.
/// An absent record still succeeds — revoking twice stays harmless.
pub fn remove_accepted(
    plugins_dir: &Path,
    config_path: &Path,
    plugin_id: &str,
) -> Result<(), FsError> {
    find_manifest(plugins_dir, plugin_id)?;

    let raw = match fs::read_to_string(config_path) {
        Ok(json) => json,
        Err(err) if err.kind() == io::ErrorKind::NotFound => "{}".to_owned(),
        Err(err) => {
            return Err(FsError::Io(format!("cannot read config: {err}")));
        }
    };
    let mut config: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|err| FsError::Io(format!("config is broken: {err}")))?;
    if let Some(section) = config
        .as_object_mut()
        .ok_or_else(|| FsError::Io("config is not a JSON object".to_owned()))?
        .get_mut("acceptedPlugins")
        .and_then(|value| value.as_object_mut())
    {
        section.remove(plugin_id);
    }

    fs::write(
        config_path,
        serde_json::to_string_pretty(&config).map_err(|err| FsError::Io(err.to_string()))?,
    )
    .map_err(|err| FsError::Io(format!("cannot write config: {err}")))?;
    Ok(())
}

/// One row of the `fx_plugins_rescan` reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub permissions: Vec<String>,
    pub accepted: bool,
}

/// Scans the folder and annotates every plugin with its accepted flag.
pub fn rescan_plugins(plugins_dir: &Path, accepted: &AcceptedPlugins) -> Vec<PluginInfo> {
    scan_plugins(plugins_dir)
        .into_iter()
        .map(|manifest| PluginInfo {
            accepted: accepted.accepts(&manifest),
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            permissions: manifest.permissions,
        })
        .collect()
}

fn map_manifest_io(err: io::Error) -> FsError {
    match err.kind() {
        io::ErrorKind::NotFound => FsError::NotFound(err.to_string()),
        _ => FsError::Io(err.to_string()),
    }
}

/// Label of the hidden sandbox webview window created in `main.rs`.
pub const SANDBOX_WINDOW_LABEL: &str = "plugin-sandbox";

/// Host -> sandbox: one accepted plugin to execute (manifest + entry code).
pub const PLUGIN_LOAD_EVENT: &str = "fx://plugin-load";
// The three names below are referenced by the frontend bridge
// (ui/src/plugins/bridge.ts); the backend itself only emits plugin-load.
/// Host -> sandbox: run one registered command of one plugin.
#[allow(dead_code)]
pub const PLUGIN_RUN_EVENT: &str = "fx://plugin-run";
/// Sandbox -> host: the commands a plugin registered at load time.
#[allow(dead_code)]
pub const PLUGIN_COMMANDS_EVENT: &str = "fx://plugin-commands";
/// Host -> sandbox: drop one plugin's code and registered commands.
pub const PLUGIN_UNLOAD_EVENT: &str = "fx://plugin-unload";
/// Sandbox -> host: the string result of a finished command.
#[allow(dead_code)]
pub const PLUGIN_RESULT_EVENT: &str = "fx://plugin-result";

/// Host -> sandbox unload payload: the id of the plugin to forget.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginUnloadPayload {
    pub id: String,
}

/// Host -> sandbox load payload: the validated manifest plus the code the
/// sandbox executes with `new Function("fx", entryCode)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginLoadPayload {
    pub id: String,
    pub manifest: PluginManifest,
    pub entry_code: String,
}

/// Reads the plugin entry code for the sandbox. Missing or unreadable entry
/// files are `Io` — the caller skips the plugin with a stderr note.
pub fn load_payload(
    plugins_dir: &Path,
    manifest: &PluginManifest,
) -> Result<PluginLoadPayload, FsError> {
    let entry_code = fs::read_to_string(plugins_dir.join(&manifest.id).join(&manifest.entry))
        .map_err(|err| FsError::Io(format!("cannot read plugin entry: {err}")))?;
    Ok(PluginLoadPayload {
        id: manifest.id.clone(),
        manifest: manifest.clone(),
        entry_code,
    })
}

/// Executes one plugin API call. `accepted` is the config record of this
/// plugin after the version/entry comparison — `None` means the plugin is not
/// (or no longer) accepted and every call is denied. The reply is always a
/// JSON string: `{"text": ...}` for fs.read, `{"entries": [...]}` for fs.list
/// and `{}` for ui.command (registration flows through events, not calls).
pub fn call_plugin_api(
    accepted: Option<&AcceptedEntry>,
    permissions: &[String],
    api: &str,
    args_json: &str,
) -> Result<String, FsError> {
    if accepted.is_none() {
        return Err(FsError::PermissionDenied(
            "plugin is not accepted".to_owned(),
        ));
    }
    match api {
        "fs.read" => {
            require_permission(permissions, api)?;
            let path = plugin_args_path(args_json)?;
            let bytes = read_preview_bytes(&path)?;
            reply_json(serde_json::json!({
                "text": String::from_utf8_lossy(&bytes).into_owned(),
            }))
        }
        "fs.list" => {
            require_permission(permissions, api)?;
            let path = plugin_args_path(args_json)?;
            let entries = list_dir(&path, &ListOptions::default())?;
            reply_json(serde_json::json!({ "entries": entries }))
        }
        "ui.command" => {
            require_permission(permissions, api)?;
            Ok("{}".to_owned())
        }
        other => Err(FsError::InvalidName(format!("unknown plugin api: {other}"))),
    }
}

/// Everything `fx_plugin_api` needs, without Tauri: locate the manifest, load
/// the accepted record from the config file and deny everything else.
pub fn plugin_api_call(
    plugins_dir: &Path,
    config_path: &Path,
    plugin_id: &str,
    api: &str,
    args_json: &str,
) -> Result<String, FsError> {
    let manifest = find_manifest(plugins_dir, plugin_id)?;
    let raw = match fs::read_to_string(config_path) {
        Ok(json) => json,
        Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
        Err(err) => return Err(FsError::Io(format!("cannot read config: {err}"))),
    };
    let accepted = AcceptedPlugins::from_config(&raw);
    let entry = accepted
        .get(plugin_id)
        .filter(|_| accepted.accepts(&manifest));
    call_plugin_api(entry, &manifest.permissions, api, args_json)
}

fn require_permission(permissions: &[String], api: &str) -> Result<(), FsError> {
    if permissions.iter().any(|permission| permission == api) {
        Ok(())
    } else {
        Err(FsError::PermissionDenied(format!(
            "plugin api {api} requires the permission {api}"
        )))
    }
}

fn plugin_args_path(args_json: &str) -> Result<PathBuf, FsError> {
    let value: serde_json::Value = serde_json::from_str(args_json)
        .map_err(|err| FsError::InvalidName(format!("invalid plugin api arguments: {err}")))?;
    let path = value
        .get("path")
        .and_then(|value| value.as_str())
        .ok_or_else(|| {
            FsError::InvalidName("plugin api arguments must carry a string \"path\"".to_owned())
        })?;
    Ok(PathBuf::from(path))
}

fn reply_json(value: serde_json::Value) -> Result<String, FsError> {
    serde_json::to_string(&value).map_err(|err| FsError::Io(err.to_string()))
}

#[cfg(test)]
mod fixtures {
    use crate::commands::test_support::{TempDir, tempdir};
    use std::fs;
    use std::path::{Path, PathBuf};

    pub(super) const VALID_MANIFEST: &str = r#"{
        "id": "example",
        "name": "Example",
        "version": "0.1.0",
        "entry": "main.js",
        "permissions": ["fs.read", "fs.list", "ui.command"]
    }"#;

    /// A `plugins` scan root whose parent `TempDir` cleans everything on drop.
    pub(super) fn scan_root() -> (TempDir, PathBuf) {
        let parent = tempdir();
        let root = parent.0.join("plugins");
        fs::create_dir_all(&root).unwrap();
        (parent, root)
    }

    pub(super) fn write_plugin(root: &Path, id: &str, manifest_json: &str, entry: Option<&[u8]>) {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(super::MANIFEST_FILE), manifest_json).unwrap();
        if let Some(bytes) = entry {
            fs::write(dir.join("main.js"), bytes).unwrap();
        }
    }

    /// A single-plugin scan root; returns the parent handle and the folder.
    pub(super) fn one_plugin(id: &str, entry: Option<&[u8]>) -> (TempDir, PathBuf) {
        let (parent, root) = scan_root();
        write_plugin(&root, id, &VALID_MANIFEST.replace("example", id), entry);
        (parent, root)
    }
}

#[cfg(test)]
mod tests {
    use super::fixtures::{VALID_MANIFEST, one_plugin, scan_root, write_plugin};
    use super::*;
    use std::fs;

    #[test]
    fn parses_a_valid_manifest() {
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();
        assert_eq!(
            manifest,
            PluginManifest {
                id: "example".to_owned(),
                name: "Example".to_owned(),
                version: "0.1.0".to_owned(),
                entry: "main.js".to_owned(),
                permissions: vec![
                    "fs.read".to_owned(),
                    "fs.list".to_owned(),
                    "ui.command".to_owned(),
                ],
            }
        );
    }

    #[test]
    fn rejects_malformed_manifest_json() {
        assert!(parse_manifest("{not json").is_err());
    }

    #[test]
    fn rejects_ids_outside_the_alphabet() {
        assert!(!is_valid_plugin_id(""));
        assert!(!is_valid_plugin_id("Example"));
        assert!(!is_valid_plugin_id("with_underscore"));
        assert!(!is_valid_plugin_id("with space"));
        assert!(!is_valid_plugin_id("пример"));
        assert!(is_valid_plugin_id("example"));
        assert!(is_valid_plugin_id("a-1"));
    }

    #[test]
    fn rejects_unknown_permissions() {
        let (_parent, root) = one_plugin("example", Some(b""));
        let mut manifest = parse_manifest(VALID_MANIFEST).unwrap();
        manifest.permissions = vec!["fs.write".to_owned()];
        assert!(matches!(
            validate_manifest(&manifest, &root.join("example")),
            Err(FsError::InvalidName(_))
        ));
    }

    #[test]
    fn accepts_the_three_known_permissions() {
        let (_parent, root) = one_plugin("example", Some(b""));
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();
        validate_manifest(&manifest, &root.join("example")).unwrap();
    }

    #[test]
    fn rejects_id_that_does_not_match_the_folder() {
        let (_parent, root) = one_plugin("other", Some(b""));
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();
        assert!(matches!(
            validate_manifest(&manifest, &root.join("other")),
            Err(FsError::InvalidName(_))
        ));
    }

    #[test]
    fn missing_entry_file_is_not_found() {
        let (_parent, root) = one_plugin("example", None);
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();
        assert!(matches!(
            validate_manifest(&manifest, &root.join("example")),
            Err(FsError::NotFound(_))
        ));
    }

    #[test]
    fn entry_must_stay_inside_the_plugin_folder() {
        let (_parent, root) = one_plugin("example", Some(b""));
        let mut manifest = parse_manifest(VALID_MANIFEST).unwrap();
        manifest.entry = "../evil.js".to_owned();
        assert!(matches!(
            validate_manifest(&manifest, &root.join("example")),
            Err(FsError::InvalidName(_))
        ));
    }

    #[test]
    fn directory_entry_is_rejected() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, None);
        fs::create_dir_all(root.join("example").join("main.js")).unwrap();
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();
        assert!(matches!(
            validate_manifest(&manifest, &root.join("example")),
            Err(FsError::NotFound(_))
        ));
    }

    #[test]
    fn load_manifest_roundtrips_a_valid_plugin() {
        let (_parent, root) = one_plugin("example", Some(b""));
        let manifest = load_manifest(&root.join("example")).unwrap();
        assert_eq!(manifest.id, "example");
    }

    #[test]
    fn scan_keeps_valid_plugins_sorted_by_id() {
        let (_parent, root) = scan_root();
        write_plugin(
            &root,
            "beta",
            VALID_MANIFEST.replace("example", "beta").as_str(),
            Some(b""),
        );
        write_plugin(
            &root,
            "alpha",
            VALID_MANIFEST.replace("example", "alpha").as_str(),
            Some(b""),
        );
        let found = scan_plugins(&root);
        assert_eq!(
            found.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            ["alpha", "beta"]
        );
    }

    #[test]
    fn scan_skips_a_broken_plugin_but_keeps_the_rest() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "broken", "{not json", None);
        write_plugin(
            &root,
            "good",
            &VALID_MANIFEST.replace("example", "good"),
            Some(b""),
        );
        let found = scan_plugins(&root);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "good");
    }

    #[test]
    fn scan_of_a_missing_folder_is_empty() {
        assert!(scan_plugins(Path::new("C:/definitely/not/here")).is_empty());
    }

    #[test]
    fn accepted_section_is_read_from_the_config() {
        let accepted = AcceptedPlugins::from_config(
            r#"{"theme":"paper","acceptedPlugins":{"example":{"version":"0.1.0","entry":"main.js"}}}"#,
        );
        assert_eq!(
            accepted.get("example"),
            Some(&AcceptedEntry {
                version: "0.1.0".to_owned(),
                entry: "main.js".to_owned(),
            })
        );
    }

    #[test]
    fn broken_or_empty_config_means_nothing_accepted() {
        assert!(AcceptedPlugins::from_config("").get("example").is_none());
        assert!(
            AcceptedPlugins::from_config("not json")
                .get("example")
                .is_none()
        );
        assert!(AcceptedPlugins::from_config("{}").get("example").is_none());
    }

    #[test]
    fn accepts_requires_matching_version_and_entry() {
        let accepted = AcceptedPlugins::from_config(
            r#"{"acceptedPlugins":{"example":{"version":"0.1.0","entry":"main.js"}}}"#,
        );
        let mut manifest = parse_manifest(VALID_MANIFEST).unwrap();
        assert!(accepted.accepts(&manifest));

        manifest.version = "0.2.0".to_owned();
        assert!(!accepted.accepts(&manifest));

        manifest.version = "0.1.0".to_owned();
        manifest.entry = "other.js".to_owned();
        assert!(!accepted.accepts(&manifest));

        assert!(
            !accepted.accepts(
                &parse_manifest(r#"{"id":"other","name":"O","version":"0.1.0","entry":"main.js","permissions":[]}"#).unwrap()
            )
        );
    }

    #[test]
    fn accept_plugin_writes_the_config_preserving_other_fields() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        let config_path = root.parent().unwrap().join("config.json");
        fs::write(&config_path, r#"{"theme":"paper","keymap":{}}"#).unwrap();

        accept_plugin(&root, &config_path, "example").unwrap();

        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).unwrap()).unwrap();
        assert_eq!(saved["theme"], "paper");
        assert_eq!(saved["acceptedPlugins"]["example"]["version"], "0.1.0");
        assert_eq!(saved["acceptedPlugins"]["example"]["entry"], "main.js");
    }

    #[test]
    fn accept_plugin_creates_the_config_when_it_is_missing() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        let config_path = root.parent().unwrap().join("config.json");

        accept_plugin(&root, &config_path, "example").unwrap();

        let accepted = AcceptedPlugins::from_config(&fs::read_to_string(&config_path).unwrap());
        assert!(accepted.get("example").is_some());
    }

    #[test]
    fn accepting_an_unknown_plugin_is_not_found() {
        let (_parent, root) = scan_root();
        let config_path = root.parent().unwrap().join("config.json");
        assert!(matches!(
            accept_plugin(&root, &config_path, "nope"),
            Err(FsError::NotFound(_))
        ));
    }

    #[test]
    fn remove_accepted_deletes_one_entry_and_keeps_the_others() {
        let (_parent, root) = scan_root();
        write_plugin(
            &root,
            "alpha",
            VALID_MANIFEST.replace("example", "alpha").as_str(),
            Some(b""),
        );
        write_plugin(
            &root,
            "beta",
            VALID_MANIFEST.replace("example", "beta").as_str(),
            Some(b""),
        );
        let config_path = root.parent().unwrap().join("config.json");
        accept_plugin(&root, &config_path, "alpha").unwrap();
        accept_plugin(&root, &config_path, "beta").unwrap();

        remove_accepted(&root, &config_path, "alpha").unwrap();

        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).unwrap()).unwrap();
        assert!(saved["acceptedPlugins"].get("alpha").is_none());
        assert_eq!(saved["acceptedPlugins"]["beta"]["version"], "0.1.0");
    }

    #[test]
    fn remove_accepted_of_the_only_entry_leaves_no_accepted_plugins() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        let config_path = root.parent().unwrap().join("config.json");
        fs::write(&config_path, r#"{"theme":"paper"}"#).unwrap();
        accept_plugin(&root, &config_path, "example").unwrap();

        remove_accepted(&root, &config_path, "example").unwrap();

        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&config_path).unwrap()).unwrap();
        assert!(saved["acceptedPlugins"].as_object().unwrap().is_empty());
        // The rest of the config survives the removal.
        assert_eq!(saved["theme"], "paper");
    }

    #[test]
    fn removing_an_unknown_plugin_is_not_found() {
        let (_parent, root) = scan_root();
        let config_path = root.parent().unwrap().join("config.json");
        assert!(matches!(
            remove_accepted(&root, &config_path, "ghost"),
            Err(FsError::NotFound(_))
        ));
    }

    #[test]
    fn rescan_reports_the_accepted_flag_from_the_config() {
        let (_parent, root) = scan_root();
        write_plugin(
            &root,
            "accepted",
            VALID_MANIFEST.replace("example", "accepted").as_str(),
            Some(b""),
        );
        write_plugin(
            &root,
            "pending",
            VALID_MANIFEST.replace("example", "pending").as_str(),
            Some(b""),
        );
        let config_path = root.parent().unwrap().join("config.json");
        accept_plugin(&root, &config_path, "accepted").unwrap();

        let accepted = AcceptedPlugins::from_config(&fs::read_to_string(&config_path).unwrap());
        let infos = rescan_plugins(&root, &accepted);
        assert_eq!(infos.len(), 2);
        assert_eq!(infos[0].id, "accepted");
        assert!(infos[0].accepted);
        assert_eq!(infos[0].name, "Example");
        assert_eq!(infos[1].id, "pending");
        assert!(!infos[1].accepted);
    }
}

#[cfg(test)]
mod plugin_api_tests {
    use super::fixtures::{VALID_MANIFEST, scan_root, write_plugin};
    use super::*;
    use crate::commands::PREVIEW_MAX_BYTES;
    use crate::commands::test_support::tempdir;
    use std::fs;
    use std::path::PathBuf;

    fn permissions(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| (*name).to_owned()).collect()
    }

    fn accepted_entry() -> AcceptedEntry {
        AcceptedEntry {
            version: "0.1.0".to_owned(),
            entry: "main.js".to_owned(),
        }
    }

    fn args_json(path: &str) -> String {
        serde_json::json!({ "path": path }).to_string()
    }

    fn temp_path(name: &str) -> (impl Drop, PathBuf) {
        let dir = tempdir();
        let path = dir.0.join(name);
        (dir, path)
    }

    #[test]
    fn a_not_accepted_plugin_is_denied() {
        let (_guard, path) = temp_path("a.txt");
        let err = call_plugin_api(
            None,
            &permissions(&["fs.list"]),
            "fs.list",
            &args_json(path.to_str().unwrap()),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn fs_read_without_the_permission_is_denied() {
        let (_guard, path) = temp_path("a.txt");
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "fs.read",
            &args_json(path.to_str().unwrap()),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn fs_read_returns_the_text_as_json() {
        let (_guard, path) = temp_path("a.txt");
        fs::write(&path, "hello").unwrap();
        let reply = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.read"]),
            "fs.read",
            &args_json(path.to_str().unwrap()),
        )
        .unwrap();
        let value: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(value["text"], "hello");
    }

    #[test]
    fn fs_read_truncates_oversized_files() {
        let (_guard, path) = temp_path("big.log");
        fs::write(&path, vec![b'a'; PREVIEW_MAX_BYTES as usize + 7]).unwrap();
        let reply = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.read"]),
            "fs.read",
            &args_json(path.to_str().unwrap()),
        )
        .unwrap();
        let value: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(
            value["text"].as_str().unwrap().chars().count(),
            PREVIEW_MAX_BYTES as usize
        );
    }

    #[test]
    fn fs_list_without_the_permission_is_denied() {
        let dir = tempdir();
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.read"]),
            "fs.list",
            &args_json(dir.0.to_str().unwrap()),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn fs_list_lists_the_requested_directory() {
        let dir = tempdir();
        fs::write(dir.0.join("a.txt"), b"x").unwrap();
        fs::create_dir_all(dir.0.join("sub")).unwrap();
        let reply = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "fs.list",
            &args_json(dir.0.to_str().unwrap()),
        )
        .unwrap();
        let value: serde_json::Value = serde_json::from_str(&reply).unwrap();
        let names: Vec<&str> = value["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["sub", "a.txt"]);
        assert_eq!(value["entries"][0]["kind"], "dir");
        assert_eq!(value["entries"][1]["kind"], "file");
    }

    #[test]
    fn ui_command_with_the_permission_returns_an_empty_object() {
        let reply = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["ui.command"]),
            "ui.command",
            "{}",
        )
        .unwrap();
        assert_eq!(reply, "{}");
    }

    #[test]
    fn ui_command_without_the_permission_is_denied() {
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "ui.command",
            "{}",
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn an_unknown_api_is_invalid_name() {
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "fs.write",
            "{}",
        )
        .unwrap_err();
        assert!(matches!(err, FsError::InvalidName(_)), "got {err:?}");
    }

    #[test]
    fn arguments_without_a_string_path_are_invalid_name() {
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "fs.list",
            "{}",
        )
        .unwrap_err();
        assert!(matches!(err, FsError::InvalidName(_)), "got {err:?}");
    }

    #[test]
    fn malformed_arguments_are_invalid_name() {
        let err = call_plugin_api(
            Some(&accepted_entry()),
            &permissions(&["fs.list"]),
            "fs.list",
            "no json",
        )
        .unwrap_err();
        assert!(matches!(err, FsError::InvalidName(_)), "got {err:?}");
    }

    #[test]
    fn plugin_api_call_of_an_unaccepted_plugin_is_denied() {
        let (parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        let config_path = parent.0.join("config.json");
        fs::write(&config_path, "{}").unwrap();

        let err = plugin_api_call(
            &root,
            &config_path,
            "example",
            "fs.list",
            &args_json(root.to_str().unwrap()),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn plugin_api_call_with_a_stale_accepted_record_is_denied() {
        let (parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        let config_path = parent.0.join("config.json");
        accept_plugin(&root, &config_path, "example").unwrap();
        // The manifest silently changed version after the user accepted it.
        fs::write(
            root.join("example").join(MANIFEST_FILE),
            VALID_MANIFEST.replace("0.1.0", "0.2.0"),
        )
        .unwrap();

        let err = plugin_api_call(
            &root,
            &config_path,
            "example",
            "fs.list",
            &args_json(root.to_str().unwrap()),
        )
        .unwrap_err();
        assert!(matches!(err, FsError::PermissionDenied(_)), "got {err:?}");
    }

    #[test]
    fn plugin_api_call_executes_for_an_accepted_plugin() {
        let (parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b""));
        fs::write(root.join("example").join("data.txt"), b"plugin data").unwrap();
        let config_path = parent.0.join("config.json");
        accept_plugin(&root, &config_path, "example").unwrap();

        let reply = plugin_api_call(
            &root,
            &config_path,
            "example",
            "fs.read",
            &args_json(root.join("example").join("data.txt").to_str().unwrap()),
        )
        .unwrap();
        let value: serde_json::Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(value["text"], "plugin data");
    }

    #[test]
    fn plugin_api_call_of_an_unknown_plugin_is_not_found() {
        let (parent, root) = scan_root();
        let config_path = parent.0.join("config.json");
        let err = plugin_api_call(&root, &config_path, "ghost", "fs.list", "{}").unwrap_err();
        assert!(matches!(err, FsError::NotFound(_)), "got {err:?}");
    }
}

#[cfg(test)]
mod load_payload_tests {
    use super::fixtures::{VALID_MANIFEST, scan_root, write_plugin};
    use super::*;

    #[test]
    fn event_names_are_stable() {
        assert_eq!(PLUGIN_LOAD_EVENT, "fx://plugin-load");
        assert_eq!(PLUGIN_RUN_EVENT, "fx://plugin-run");
        assert_eq!(PLUGIN_COMMANDS_EVENT, "fx://plugin-commands");
        assert_eq!(PLUGIN_RESULT_EVENT, "fx://plugin-result");
        assert_eq!(PLUGIN_UNLOAD_EVENT, "fx://plugin-unload");
        assert_eq!(SANDBOX_WINDOW_LABEL, "plugin-sandbox");
    }

    #[test]
    fn the_unload_payload_serializes_the_plugin_id() {
        let value = serde_json::to_value(PluginUnloadPayload {
            id: "example".to_owned(),
        })
        .unwrap();
        assert_eq!(value["id"], "example");
    }

    #[test]
    fn payload_carries_the_manifest_and_the_entry_code() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, Some(b"console.log('hi')"));
        let manifest = find_manifest(&root, "example").unwrap();

        let payload = load_payload(&root, &manifest).unwrap();
        assert_eq!(payload.id, "example");
        assert_eq!(payload.manifest, manifest);
        assert_eq!(payload.entry_code, "console.log('hi')");

        let value = serde_json::to_value(&payload).unwrap();
        assert_eq!(value["id"], "example");
        assert_eq!(value["entryCode"], "console.log('hi')");
        assert_eq!(value["manifest"]["version"], "0.1.0");
    }

    #[test]
    fn a_missing_entry_file_is_an_io_error() {
        let (_parent, root) = scan_root();
        write_plugin(&root, "example", VALID_MANIFEST, None);
        let manifest = parse_manifest(VALID_MANIFEST).unwrap();

        assert!(matches!(
            load_payload(&root, &manifest),
            Err(FsError::Io(_))
        ));
    }
}
