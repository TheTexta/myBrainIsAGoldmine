import { Socket } from 'node:net';

// Loaded only in the isolated offline build child. Block all outbound sockets
// (including fetch/http/S3) rather than trusting the absence of credentials.
Socket.prototype.connect = function () {
    throw new Error('Network access is disabled during local offline verification.');
};
