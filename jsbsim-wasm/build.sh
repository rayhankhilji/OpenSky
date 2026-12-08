#!/usr/bin/env bash
# Builds JSBSim to WebAssembly. Requires an activated emsdk and a JSBSim checkout.
#   JSBSIM_SRC=/path/to/jsbsim BUILD=/tmp/jsb-build ./build.sh
# Built against JSBSim commit a726e8f3add6d0e6e9c63f6b71a66c07d761c3e2 (LGPL-2.1).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="${JSBSIM_SRC:?set JSBSIM_SRC}"
build="${BUILD:-$here/.build}"
out="$here/../client/public/jsbsim"
mkdir -p "$build" "$out"
(cd "$build" && emcmake cmake "$src" -DBUILD_DOCS=OFF -DBUILD_PYTHON_MODULE=OFF -DBUILD_TESTING=OFF \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_FLAGS="-fwasm-exceptions" -DCMAKE_C_FLAGS="-fwasm-exceptions" >/dev/null && emmake make -j8 libJSBSim >/dev/null)
inc=(-I"$src/src" -I"$build/src")
em++ -O3 -fwasm-exceptions "${inc[@]}" "$here/jsbsim_wasm.cpp" "$build/src/libJSBSim.a" \
  -o "$out/jsbsim.mjs" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createJSBSim -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_jsb_load,_jsb_prop,_jsb_get,_jsb_set,_jsb_get_many,_jsb_set_dt,_jsb_init,_jsb_run,_jsb_get_named,_jsb_set_named,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,ccall,cwrap,HEAPF64,HEAP32,stringToNewUTF8
ls -la "$out"
