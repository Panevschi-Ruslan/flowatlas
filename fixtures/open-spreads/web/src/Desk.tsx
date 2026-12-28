import * as desk from './desk';
import * as filled from './filled';
import * as generic from './generic';
import * as harder from './harder';

export const Desk = () => <p>{[...Object.keys(desk), ...Object.keys(generic), ...Object.keys(filled), ...Object.keys(harder)].join(', ')}</p>;
