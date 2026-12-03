// AUTO-GENERATED from devlog.categories.json — DO NOT EDIT.
// Run `node scripts/devlog/generate-categories.mjs` to regenerate.

pub const DEVLOG_SCHEMA_VERSION: u32 = 1;
pub const NUM_CATEGORIES: usize = 11;

#[repr(u8)]
#[derive(Copy, Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum DevLogLevel {
    Off = 0,
    Error = 1,
    Warn = 2,
    Info = 3,
    Debug = 4,
    Trace = 5,
}

impl DevLogLevel {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Error => "error",
            Self::Warn => "warn",
            Self::Info => "info",
            Self::Debug => "debug",
            Self::Trace => "trace",
        }
    }

    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Off,
            1 => Self::Error,
            2 => Self::Warn,
            3 => Self::Info,
            4 => Self::Debug,
            5 => Self::Trace,
            _ => Self::Off,
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "off" => Some(Self::Off),
            "error" => Some(Self::Error),
            "warn" => Some(Self::Warn),
            "info" => Some(Self::Info),
            "debug" => Some(Self::Debug),
            "trace" => Some(Self::Trace),
            _ => None,
        }
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum DevLogCategory {
    General = 0,
    Preview = 1,
    Decode = 2,
    Audio = 3,
    Timeline = 4,
    Text = 5,
    Ipc = 6,
    Export = 7,
    Process = 8,
    Console = 9,
    Devlog = 10,
}

impl DevLogCategory {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::General => "general",
            Self::Preview => "preview",
            Self::Decode => "decode",
            Self::Audio => "audio",
            Self::Timeline => "timeline",
            Self::Text => "text",
            Self::Ipc => "ipc",
            Self::Export => "export",
            Self::Process => "process",
            Self::Console => "console",
            Self::Devlog => "devlog",
        }
    }

    pub const fn default_level(self) -> DevLogLevel {
        match self {
            Self::General => DevLogLevel::Info,
            Self::Preview => DevLogLevel::Info,
            Self::Decode => DevLogLevel::Info,
            Self::Audio => DevLogLevel::Info,
            Self::Timeline => DevLogLevel::Info,
            Self::Text => DevLogLevel::Info,
            Self::Ipc => DevLogLevel::Info,
            Self::Export => DevLogLevel::Info,
            Self::Process => DevLogLevel::Info,
            Self::Console => DevLogLevel::Info,
            Self::Devlog => DevLogLevel::Info,
        }
    }

    pub fn from_u8(v: u8) -> Option<Self> {
        match v {
            0 => Some(Self::General),
            1 => Some(Self::Preview),
            2 => Some(Self::Decode),
            3 => Some(Self::Audio),
            4 => Some(Self::Timeline),
            5 => Some(Self::Text),
            6 => Some(Self::Ipc),
            7 => Some(Self::Export),
            8 => Some(Self::Process),
            9 => Some(Self::Console),
            10 => Some(Self::Devlog),
            _ => None,
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim().to_ascii_lowercase().as_str() {
            "general" => Some(Self::General),
            "preview" => Some(Self::Preview),
            "decode" => Some(Self::Decode),
            "audio" => Some(Self::Audio),
            "timeline" => Some(Self::Timeline),
            "text" => Some(Self::Text),
            "ipc" => Some(Self::Ipc),
            "export" => Some(Self::Export),
            "process" => Some(Self::Process),
            "console" => Some(Self::Console),
            "devlog" => Some(Self::Devlog),
            _ => None,
        }
    }
}

pub const CATEGORY_NAMES: [&str; NUM_CATEGORIES] = [
    "general",
    "preview",
    "decode",
    "audio",
    "timeline",
    "text",
    "ipc",
    "export",
    "process",
    "console",
    "devlog",
];

pub const CATEGORY_DEFAULT_LEVELS: [u8; NUM_CATEGORIES] = [
    3,
    3,
    3,
    3,
    3,
    3,
    3,
    3,
    3,
    3,
    3,
];
