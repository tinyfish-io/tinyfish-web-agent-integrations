import { createApp } from '../src/app.js';
import { loadConfigFromEnv } from '../src/config.js';

const config = loadConfigFromEnv();
const { app } = createApp({ config });

export default app;
