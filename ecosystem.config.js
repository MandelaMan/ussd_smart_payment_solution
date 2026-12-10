// PM2 process layout: API + background worker.
// Production (default):  pm2 startOrReload ecosystem.config.js --update-env
// Staging:               PM2_APP_PREFIX=ussd_staging pm2 startOrReload ecosystem.config.js --update-env
const prefix = process.env.PM2_APP_PREFIX || "ussd_prod";

module.exports = {
  apps: [
    {
      name: `${prefix}_api`,
      script: "index.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "600M",
      env: {
        NODE_ENV: "production",
        GIT_COMMIT: process.env.GIT_COMMIT || "",
      },
    },
    {
      name: `${prefix}_worker`,
      script: "workers/index.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "400M",
      env: {
        NODE_ENV: "production",
        GIT_COMMIT: process.env.GIT_COMMIT || "",
      },
    },
  ],
};
