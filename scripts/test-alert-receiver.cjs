#!/usr/bin/env node
'use strict';

const http = require('http');

const PORT = parseInt(process.env.PORT || '9999', 10);
const received = [];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', uptime: process.uptime(), alerts_received: received.length }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/summary') {
    const firing = received.filter(e => e.status === 'firing').length;
    const resolved = received.filter(e => e.status === 'resolved').length;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ total: received.length, firing, resolved, entries: received }));
    return;
  }

  if (req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const ts = new Date().toISOString();
        const entry = {
          timestamp: ts,
          status: payload.status,
          receiver: payload.receiver,
          commonLabels: payload.commonLabels,
          alerts: payload.alerts?.map(a => ({
            status: a.status,
            labels: a.labels,
            annotations: a.annotations,
            startsAt: a.startsAt,
            endsAt: a.endsAt,
          })) || [],
        };
        received.push(entry);

        console.log(`\n=== ALERT RECEIVED at ${ts} ===`);
        console.log(`Status: ${payload.status}`);
        console.log(`Receiver: ${payload.receiver}`);
        console.log(`External URL: ${payload.externalURL}`);
        console.log(`Common Labels: ${JSON.stringify(payload.commonLabels)}`);
        console.log(`Alerts (${entry.alerts.length}):`);
        for (const alert of entry.alerts) {
          console.log(`  - [${alert.status}] ${alert.labels.alertname} (${alert.labels.severity || 'none'})`);
          if (alert.annotations?.summary) console.log(`    summary: ${alert.annotations.summary}`);
        }
        console.log(`Total received: ${received.length}`);
        console.log('========================================\n');

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, received: received.length }));
      } catch (err) {
        console.error(`Parse error: ${err.message}`);
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  res.writeHead(405);
  res.end('Method Not Allowed');
});

server.listen(PORT, '0.0.0.0', () => {
  if (process.env.QUIET !== '1') {
    console.log(`Test alert receiver listening on http://localhost:${PORT}`);
    console.log(`  POST /            - receive Alertmanager webhook`);
    console.log(`  GET  /health      - health check`);
    console.log(`  GET  /summary     - received alert summary`);
  }
});

process.on('SIGTERM', () => {
  console.log(`\nShutting down. Received ${received.length} alerts total.`);
  server.close(() => process.exit(0));
});

process.on('SIGINT', () => {
  console.log(`\nShutting down. Received ${received.length} alerts total.`);
  server.close(() => process.exit(0));
});
