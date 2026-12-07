// Temporary screenshot server. Real application authentication is not changed.
import express from "express";
import path from "node:path";
import {readFile} from "node:fs/promises";
import {financialWorkspaceFixtures} from "./financial-workspace-fixtures.mjs";
const source=await readFile("scripts/verify-accent-themes.mjs","utf8");
const fixture=source.slice(source.indexOf("function fixtures()"),source.indexOf("\nawait browser.command"));
const root=path.resolve("dist/public");
const html=(await readFile(path.join(root,"index.html"),"utf8")).replace("<head>",`<head><script>(${fixture})();(${financialWorkspaceFixtures.toString()})();</script>`);
const app=express();
app.all("/api/*",(_req,res)=>res.status(410).json({message:"Unexpected requests disabled in fictional screenshot server"}));
app.use(express.static(root));
app.get("*",(_req,res)=>res.type("html").send(html));
app.listen(8099,"0.0.0.0",()=>console.log("Fictional financial screenshots ready on 8099; all server API routes fail closed."));
