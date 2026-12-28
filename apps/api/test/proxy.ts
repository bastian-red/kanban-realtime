import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/**
 * The server `url` names, behind a port a test can close: gone for the process under test
 * alone. `cut` drops every connection and refuses new ones. `freeze` keeps them open and
 * answers nothing.
 */
export async function proxyTo(url: string) {
  const { port: targetPort, hostname } = new URL(url);
  const sockets = new Set<Socket>();
  let frozen = false;
  const server = createServer((client) => {
    const upstream = connect(Number(targetPort), hostname);
    client.pipe(upstream).pipe(client);
    if (frozen) upstream.unpipe(client);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
  });
  const listen = async (port: number) => {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  };
  const drop = () => {
    for (const socket of sockets) socket.destroy();
  };
  await listen(0);
  const { port } = server.address() as AddressInfo;
  const proxied = new URL(url);
  proxied.host = `127.0.0.1:${port}`;
  return {
    url: proxied.toString(),
    cut: () => {
      server.close();
      drop();
    },
    restore: () => listen(port),
    freeze: () => {
      frozen = true;
      for (const socket of sockets) socket.unpipe();
    },
    thaw: () => {
      frozen = false;
      drop();
    },
  };
}
