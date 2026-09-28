/**
 * The assistant's settings layer.
 *
 * `modelRegistry` is the engine API the screen is built against and is exported
 * unchanged; everything else here is the UI that drives it plus the pure logic
 * that UI leans on (draft validation, the connection probe) so both are testable
 * without a renderer.
 */
export { AiSettingsScreen } from './AiSettingsScreen';
export { EngineSelector, engineScopeLabel } from './EngineSelector';
export { EndpointCard } from './EndpointCard';
export { EndpointForm } from './EndpointForm';
export { PrivacyNote } from './PrivacyNote';
export {
  DEFAULT_TEST_TIMEOUT_MS,
  connectionOutcomeTitleKey,
  isConnectionProblem,
  testEndpointConnection,
  type ConnectionOutcome,
} from './connectionTest';
export {
  EMPTY_ENDPOINT_DRAFT,
  firstErrorField,
  isValidBaseUrl,
  validateEndpointDraft,
  type EndpointDraft,
  type EndpointFieldErrors,
  type ValidatedEndpointDraft,
} from './endpointValidation';
export {
  AUTO_ENGINE_ID,
  LOCAL_MODEL_ENGINE_ID,
  RULES_ENGINE_ID,
  describeEngineKind,
  getActiveEngine,
  getSelectedEngineId,
  listEngineOptions,
  listEngines,
  resetActiveEngine,
  rulesEngineDescriptor,
  setActiveEngine,
  unavailableEngine,
  type EngineDescriptor,
  type EngineKind,
  type EngineScope,
} from './modelRegistry';
