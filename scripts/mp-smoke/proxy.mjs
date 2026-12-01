/**
 * A TCP proxy on 127.0.0.1 that stands in for the network between one player and the host server.
 * It adds a one-way delay with jitter in each direction (bytes stay in order, as TCP keeps them), and it can lose
 * the connection in two ways:
 *   cut()    resets every connection and refuses new ones, like a Wi-Fi drop that both ends notice at once
 *   stall()  keeps connections open but delivers nothing, like a dead route that neither end is told about
 * restore() ends either. WebSocket frames pass through untouched.
 */
import net from 'node:net';

const LOOPBACK = '127.0.0.1';

export async function startLinkProxy({ targetPort, delayMs = 0, jitterMs = 0, random = Math.random }) {
  const links = new Set();
  let refusing = false;
  let stalled = false;
  const stats = { opened: 0, refused: 0, cuts: 0, stalls: 0, bytesUp: 0, bytesDown: 0 };

  /** One direction. Each chunk gets its own delay, but never overtakes the one before it. */
  function direction(from, to, counter) {
    const queue = [];
    let timer = null;
    let latest = 0;
    let stopped = false;

    const deliver = (item) => {
      if (item.chunk) {
        stats[counter] += item.chunk.length;
        if (to.writable) to.write(item.chunk);
      } else if (item.end) {
        to.end();
      } else {
        to.destroy();
      }
    };
    const pump = () => {
      clearTimeout(timer);
      timer = null;
      if (stopped || stalled) return;
      const now = performance.now();
      while (queue.length > 0 && queue[0].at <= now) deliver(queue.shift());
      if (queue.length > 0) timer = setTimeout(pump, Math.max(1, queue[0].at - now));
    };
    const push = (item) => {
      if (stopped) return;
      const wait = delayMs + (jitterMs > 0 ? (random() * 2 - 1) * jitterMs : 0);
      latest = Math.max(latest, performance.now() + Math.max(0, wait));
      queue.push({ ...item, at: latest });
      if (timer === null) pump();
    };

    let ended = false;
    from.on('data', (chunk) => push({ chunk }));
    from.on('end', () => {
      ended = true;
      push({ end: true });
    });
    from.on('close', () => {
      if (!ended) push({ destroy: true }); // reset by its end: pass that on after what was already on the way
    });

    return {
      pump,
      stop() {
        stopped = true;
        clearTimeout(timer);
        queue.length = 0;
      },
    };
  }

  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    client.on('error', () => {});
    if (refusing) {
      stats.refused++;
      client.resetAndDestroy();
      return;
    }
    stats.opened++;
    const upstream = net.connect({ host: LOOPBACK, port: targetPort, allowHalfOpen: true });
    upstream.on('error', () => {});
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    const link = { client, upstream, directions: [] };
    link.directions.push(direction(client, upstream, 'bytesUp'), direction(upstream, client, 'bytesDown'));
    links.add(link);
    let open = 2;
    const closed = () => {
      if (--open === 0) links.delete(link);
    };
    client.once('close', closed);
    upstream.once('close', closed);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: LOOPBACK, port: 0 }, resolve);
  });

  const destroyAll = () => {
    for (const link of links) {
      for (const d of link.directions) d.stop();
      link.client.resetAndDestroy();
      link.upstream.destroy();
    }
    links.clear();
  };

  return {
    port: server.address().port,
    delayMs,
    jitterMs,
    stats,
    get connections() {
      return links.size;
    },
    cut() {
      stats.cuts++;
      refusing = true;
      destroyAll();
    },
    stall() {
      stats.stalls++;
      stalled = true;
    },
    restore() {
      refusing = false;
      if (!stalled) return;
      stalled = false;
      for (const link of links) for (const d of link.directions) d.pump();
    },
    close() {
      destroyAll();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
