#!/usr/bin/env node
// Execute only through the protected harvey-research-smoke environment.
import {runBraveSmoke} from "./brave-live-smoke-core.mjs";
const result=await runBraveSmoke();
console.log(JSON.stringify(result));
