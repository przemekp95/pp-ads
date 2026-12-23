import { simulate } from "../tests/delivery-simulator.js";
console.log(JSON.stringify([simulate("A"), simulate("B")], null, 2));
