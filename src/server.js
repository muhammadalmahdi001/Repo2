import { createApp } from './app.js';

// Local use only: there is no authentication, so the server does not listen on the network.
createApp().listen(process.env.PORT ?? 3000, process.env.HOST ?? '127.0.0.1');
