module.exports = {
  apps: [
    {
      name: 'vibe-chat',
      script: 'server/index.js',
      instances: 1, // Keep 1 instance for local SQLite + in-memory Socket.IO presence map
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '450M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      },
      time: true
    }
  ]
};
