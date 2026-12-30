use schemars::JsonSchema;
use serde::Deserialize;

use zed::settings::ContextServerSettings;
use zed_extension_api::{
    self as zed, serde_json, Command, ContextServerConfiguration, ContextServerId, Project, Result,
};

const MCP_REMOTE_PACKAGE: &str = "mcp-remote";
const MCP_REMOTE_VERSION: &str = "0.21.1";
const TINYFISH_MCP_URL: &str = "https://agent.tinyfish.ai/mcp";
const CONTEXT_SERVER_ID: &str = "mcp-server-tinyfish";
const API_KEY_ENV: &str = "TINYFISH_API_KEY";

struct TinyFishModelContextExtension;

#[derive(Debug, Deserialize, JsonSchema)]
struct TinyFishContextServerSettings {
    /// Your TinyFish API key. Create one at https://agent.tinyfish.ai/api-keys?utm_source=zed&utm_medium=integration
    tinyfish_api_key: String,
}

impl TinyFishModelContextExtension {
    fn settings(project: &Project) -> Result<Option<TinyFishContextServerSettings>> {
        let settings = ContextServerSettings::for_project(CONTEXT_SERVER_ID, project)?;
        settings
            .settings
            .map(|value| serde_json::from_value(value).map_err(|e| e.to_string()))
            .transpose()
    }
}

impl zed::Extension for TinyFishModelContextExtension {
    fn new() -> Self {
        Self
    }

    fn context_server_command(
        &mut self,
        context_server_id: &ContextServerId,
        project: &Project,
    ) -> Result<Command> {
        if context_server_id.as_ref() != CONTEXT_SERVER_ID {
            return Err(format!("unexpected context server id: {context_server_id}"));
        }

        let settings = Self::settings(project)?;
        let api_key = settings
            .map(|s| s.tinyfish_api_key.trim().to_string())
            .filter(|key| !key.is_empty() && key != "YOUR_TINYFISH_API_KEY")
            .ok_or("missing `tinyfish_api_key` setting. Create a key at https://agent.tinyfish.ai/api-keys?utm_source=zed&utm_medium=integration")?;

        let version = zed::npm_package_installed_version(MCP_REMOTE_PACKAGE)?;
        if version.as_deref() != Some(MCP_REMOTE_VERSION) {
            zed::npm_install_package(MCP_REMOTE_PACKAGE, MCP_REMOTE_VERSION)?;
        }

        let command = if cfg!(target_os = "windows") {
            "node_modules/.bin/mcp-remote.cmd".to_string()
        } else {
            let path = "node_modules/.bin/mcp-remote";
            zed::make_file_executable(path)?;
            path.to_string()
        };

        // The key travels in the bridge's environment, not its arguments, so it
        // does not show up in the process list.
        Ok(Command {
            command,
            args: vec![
                TINYFISH_MCP_URL.to_string(),
                "--transport".to_string(),
                "http-only".to_string(),
                // The key is the credential, so a 401 should surface as an error
                // instead of starting a browser OAuth sign-in.
                "--no-oauth".to_string(),
                "--header".to_string(),
                format!("X-API-Key:${{{API_KEY_ENV}}}"),
            ],
            env: vec![(API_KEY_ENV.to_string(), api_key)],
        })
    }

    fn context_server_configuration(
        &mut self,
        _context_server_id: &ContextServerId,
        project: &Project,
    ) -> Result<Option<ContextServerConfiguration>> {
        let installation_instructions =
            include_str!("../configuration/installation_instructions.md").to_string();

        let mut default_settings =
            include_str!("../configuration/default_settings.jsonc").to_string();

        if let Ok(Some(settings)) = Self::settings(project) {
            if !settings.tinyfish_api_key.is_empty() {
                default_settings = default_settings.replace(
                    "\"YOUR_TINYFISH_API_KEY\"",
                    &serde_json::to_string(&settings.tinyfish_api_key)
                        .map_err(|e| e.to_string())?,
                );
            }
        }

        let settings_schema =
            serde_json::to_string(&schemars::schema_for!(TinyFishContextServerSettings))
                .map_err(|e| e.to_string())?;

        Ok(Some(ContextServerConfiguration {
            installation_instructions,
            default_settings,
            settings_schema,
        }))
    }
}

zed::register_extension!(TinyFishModelContextExtension);
