use crate::platform::PlatformBackend;
use crate::protocol::SessionId;
use crate::types::{DesktopFrame, InputEvent};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionState {
    Idle,
    Hosting,
    Viewing,
    Reconnecting,
    Stopped,
}

pub struct GuptEngine<B: PlatformBackend> {
    backend: B,
    state: SessionState,
    session_id: Option<SessionId>,
}

impl<B: PlatformBackend> GuptEngine<B> {
    pub fn new(backend: B) -> Self {
        Self { backend, state: SessionState::Idle, session_id: None }
    }

    pub fn state(&self) -> SessionState { self.state }

    pub fn session_id(&self) -> Option<&SessionId> { self.session_id.as_ref() }

    pub fn start_hosting(&mut self, session_id: SessionId) -> Result<(), String> {
        if !session_id.is_valid_short_code() {
            return Err("invalid session id".to_string());
        }
        self.backend.start_capture()?;
        self.session_id = Some(session_id);
        self.state = SessionState::Hosting;
        Ok(())
    }

    pub fn next_host_frame(&mut self) -> Result<Option<DesktopFrame>, String> {
        match self.state {
            SessionState::Hosting => self.backend.next_frame(),
            _ => Err("engine is not hosting".to_string()),
        }
    }

    pub fn apply_remote_input(&mut self, event: InputEvent) -> Result<(), String> {
        match self.state {
            SessionState::Hosting => self.backend.inject_input(event),
            _ => Err("engine is not hosting".to_string()),
        }
    }

    pub fn stop(&mut self) {
        self.state = SessionState::Stopped;
        self.session_id = None;
    }
}

#[cfg(test)]
mod tests {
    use super::{GuptEngine, SessionState};
    use crate::platform::{PlatformBackend, PlatformCapabilities};
    use crate::protocol::SessionId;
    use crate::types::{DesktopFrame, InputEvent};

    struct FakeBackend {
        started: bool,
        fail_start: bool,
        input_calls: usize,
    }

    impl FakeBackend {
        fn new() -> Self {
            Self { started: false, fail_start: false, input_calls: 0 }
        }
    }

    impl PlatformBackend for FakeBackend {
        fn capabilities(&self) -> PlatformCapabilities {
            PlatformCapabilities {
                os_name: "test",
                can_capture_screen: true,
                can_inject_input: true,
                requires_screen_permission: false,
                requires_accessibility_permission: false,
                supports_hardware_video: false,
            }
        }

        fn start_capture(&mut self) -> Result<(), String> {
            if self.fail_start {
                return Err("capture permission denied".to_string());
            }
            self.started = true;
            Ok(())
        }

        fn next_frame(&mut self) -> Result<Option<DesktopFrame>, String> {
            if !self.started {
                return Err("capture has not started".to_string());
            }
            Ok(None)
        }

        fn inject_input(&mut self, _event: InputEvent) -> Result<(), String> {
            self.input_calls += 1;
            Ok(())
        }
    }

    fn sample_input() -> InputEvent {
        InputEvent::Key { virtual_key: 65, down: true }
    }

    #[test]
    fn starts_host_session_and_exposes_session_id() {
        let mut engine = GuptEngine::new(FakeBackend::new());
        engine.start_hosting(SessionId::new("ABC123")).unwrap();
        assert_eq!(engine.state(), SessionState::Hosting);
        assert_eq!(engine.session_id().unwrap().as_str(), "ABC123");
        assert_eq!(engine.next_host_frame().unwrap(), None);
    }

    #[test]
    fn rejects_invalid_session_without_starting_capture() {
        let mut engine = GuptEngine::new(FakeBackend::new());
        assert!(engine.start_hosting(SessionId::new("bad code")).is_err());
        assert_eq!(engine.state(), SessionState::Idle);
        assert!(engine.session_id().is_none());
        assert!(!engine.backend.started);
    }

    #[test]
    fn capture_start_failure_does_not_enter_hosting_state() {
        let mut backend = FakeBackend::new();
        backend.fail_start = true;
        let mut engine = GuptEngine::new(backend);
        assert!(engine.start_hosting(SessionId::new("ABC123")).is_err());
        assert_eq!(engine.state(), SessionState::Idle);
        assert!(engine.session_id().is_none());
    }

    #[test]
    fn frame_and_input_are_rejected_outside_hosting_state() {
        let mut engine = GuptEngine::new(FakeBackend::new());
        assert!(engine.next_host_frame().is_err());
        assert!(engine.apply_remote_input(sample_input()).is_err());
        assert_eq!(engine.backend.input_calls, 0);
    }

    #[test]
    fn input_is_forwarded_only_while_hosting() {
        let mut engine = GuptEngine::new(FakeBackend::new());
        engine.start_hosting(SessionId::new("ABC123")).unwrap();
        engine.apply_remote_input(sample_input()).unwrap();
        assert_eq!(engine.backend.input_calls, 1);
    }

    #[test]
    fn stop_clears_session_and_disables_host_operations() {
        let mut engine = GuptEngine::new(FakeBackend::new());
        engine.start_hosting(SessionId::new("ABC123")).unwrap();
        engine.stop();
        assert_eq!(engine.state(), SessionState::Stopped);
        assert!(engine.session_id().is_none());
        assert!(engine.next_host_frame().is_err());
        assert!(engine.apply_remote_input(sample_input()).is_err());
        assert_eq!(engine.backend.input_calls, 0);
    }
}
