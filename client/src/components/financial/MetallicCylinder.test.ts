import {test} from "node:test";
import assert from "node:assert/strict";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {CylinderBar} from "./MetallicCylinder";
test("shared cylinders retain signed geometry without false bars at zero",()=>{
  assert.equal(renderToStaticMarkup(createElement(CylinderBar,{width:20,height:0,value:0})),"");
  const negative=renderToStaticMarkup(createElement(CylinderBar,{x:0,y:60,width:20,height:-40,value:-40}));
  assert(negative.includes('y="28"'));assert(negative.includes('height="32"'));assert(negative.includes('cy="60"'));
});
test("cylinder depth uses reusable theme colors and no animation or blur",()=>{
  const output=renderToStaticMarkup(createElement(CylinderBar,{width:20,height:40,value:40}));
  assert(output.includes("--ff-chart-cylinder-edge"));assert(output.includes("--ff-user-accent-chart"));
  assert(!/animate|filter=|foreignObject/.test(output));assert.equal((output.match(/<ellipse/g)??[]).length,2);
});
