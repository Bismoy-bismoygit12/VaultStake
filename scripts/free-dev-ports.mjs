import { execSync } from 'node:child_process';
import net from 'node:net';

const PORTS = [3000, 4000];

function isPortOpen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '::');
  });
}

function freeWindowsPorts(ports) {
  const pidList = new Set();
  try {
    const netstatOut = execSync('netstat -ano -p tcp', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of netstatOut.split(/\r?\n/)) {
      if (!line.includes('LISTENING')) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const localAddr = parts[1];
      const pid = Number(parts[parts.length - 1]);
      if (!pid || pid === process.pid || pid === process.ppid) continue;
      const portMatch = /:(\d+)$/.exec(localAddr);
      if (portMatch && ports.includes(Number(portMatch[1]))) {
        pidList.add(pid);
      }
    }
  } catch {
    return;
  }

  for (const pid of pidList) {
    try {
      const taskOut = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      if (taskOut.toLowerCase().includes('node.exe')) {
        execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      }
    } catch {
      // Ignore already-exited processes
    }
  }

  // Also clean up detached parent `tsx watch` / `concurrently` processes for this workspace
  try {
    const psCmd =
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and ($_.CommandLine -like '*tsx*src/index.ts*' -or $_.CommandLine -like '*next*dev -p 3000*') -and $_.ProcessId -ne " +
      process.pid +
      ' } | ForEach-Object { $_.ProcessId }';
    const extraPids = execSync(`powershell -NoProfile -Command "${psCmd}"`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const line of extraPids.split(/\r?\n/)) {
      const pid = Number(line.trim());
      if (pid && pid !== process.pid && pid !== process.ppid) {
        try {
          execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

function freePosixPorts(ports) {
  for (const port of ports) {
    try {
      const pids = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const line of pids.split(/\r?\n/)) {
        const pid = Number(line.trim());
        if (pid && pid !== process.pid && pid !== process.ppid) {
          process.kill(pid, 'SIGKILL');
        }
      }
    } catch {
      // ignore if port free or lsof absent
    }
  }
}

async function main() {
  if (process.platform === 'win32') {
    freeWindowsPorts(PORTS);
  } else {
    freePosixPorts(PORTS);
  }

  // Wait briefly for OS socket release
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    const checks = await Promise.all(PORTS.map((p) => isPortOpen(p)));
    if (checks.every(Boolean)) break;
    await new Promise((r) => setTimeout(r, 150));
  }
}

main().catch(() => {
  process.exit(0);
});
