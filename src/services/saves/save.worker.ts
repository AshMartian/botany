import { gameValidators } from './gameValidators';
import { SaveHost } from './host';

const host = new SaveHost((reply) => self.postMessage(reply), gameValidators);
self.onmessage = (event) => void host.receive(event.data).catch(() => host.fail());
self.onmessageerror = () => host.fail();
