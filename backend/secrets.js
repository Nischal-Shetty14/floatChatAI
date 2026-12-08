import { 
  getGeminiApiKey, 
  getTwilioConfig, 
  getSessionSecret as getSecretFromConfig 
} from './config.js';

export function loadGeminiApiKey() {
  return getGeminiApiKey();
}

export function loadTwilioConfig() {
  return getTwilioConfig();
}

export function getSessionSecret() {
  return getSecretFromConfig();
}
