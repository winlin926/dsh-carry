import { createSocket } from 'node:dgram'
import { PRIVATE_IPV4 } from '../host/network.js'

// The query is anonymous. A reply is only a hint, never proof of pairing.
const DISCOVERY_PORT = 43128

export function discoveryReply(query: string, fingerprint: string, port: number): string | undefined {
  if (/^dsh-carry\/1 [a-f0-9]{32}$/.test(query)) return `${query} ${fingerprint} ${port}`
}

/** One listener per active HTTP gateway. Broadcast reaches profiles sharing the UDP port. */
export function listenForComputers(fingerprint: string, port: number, accept: (address: string) => boolean) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  socket.on('message', (packet, peer) => {
    if (packet.length !== 44 || !PRIVATE_IPV4.test(peer.address)) return
    const reply = discoveryReply(packet.toString(), fingerprint, port)
    if (reply && accept(peer.address)) socket.send(reply, peer.port, peer.address, () => {})
  })
  // Discovery is optional on networks where UDP is unavailable. HTTP remains usable.
  socket.on('error', () => {})
  socket.bind(DISCOVERY_PORT)
  socket.unref()
  return () => socket.close()
}
