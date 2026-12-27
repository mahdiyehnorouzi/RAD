/** The worker uses Nest's compiled decorator metadata, not tsx transpilation. */
console.error(
  "Run npm run build followed by node dist/commission-notification-worker.js with the API environment.",
);
process.exitCode = 1;
