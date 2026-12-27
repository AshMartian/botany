import { Tool } from '../../Tool';

export class Pickaxe extends Tool {
  constructor(quantity = 1) {
    super('pickaxe', quantity);
  }
}
