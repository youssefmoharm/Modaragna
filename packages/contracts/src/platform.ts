type Env = Record<string, string | undefined>;

/**
 * Demo or live. In a demo (the default) the student information system, the photo portal, the
 * cameras and speech recognition are simulated and labelled as such. In a live installation
 * (SIMULATE_EXTERNALS=false) nothing is made up: data comes from people, imports and devices,
 * and a feature whose source is not connected says so.
 */
export const simulateExternals = (env: Env = process.env): boolean => env.SIMULATE_EXTERNALS !== 'false';

/** Whether a real speech-to-text service is configured. */
export const transcriptionConfigured = (env: Env = process.env): boolean => !!(env.ASR_URL || env.OPENAI_API_KEY);

/** What the web app needs to know about this installation. */
export type Platform = { simulated: boolean; transcription: boolean };
