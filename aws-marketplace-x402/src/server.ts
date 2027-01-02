import { createApp } from './app.js';
import { loadConfigFromEnv } from './config.js';

const config = loadConfigFromEnv();
const { app } = createApp({ config });

app.listen(config.port, () => {
  console.log(
    JSON.stringify({
      event: 'server_started',
      port: config.port,
      serviceUrl: config.serviceUrl,
      productId: config.productId,
      signingMode: config.signingMode,
      quoteOnlyMode: config.quoteOnlyMode,
    })
  );
});
