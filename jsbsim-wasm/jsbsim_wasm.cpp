// Minimal C API over JSBSim for WebAssembly. Properties are accessed through integer handles
// (registered once) so per-frame reads and writes avoid string lookups.
#include <emscripten/emscripten.h>
#include <memory>
#include <string>
#include <vector>
#include "FGFDMExec.h"
#include "initialization/FGInitialCondition.h"
#include "input_output/FGPropertyManager.h"
#include "simgear/misc/sg_path.hxx"

using namespace JSBSim;

// Like FlightGear: JSBSim's properties live under /fdm/jsbsim and absolute paths (/controls/...,
// /consumables/...) resolve from the tree root, so aircraft written for FlightGear work unchanged.
static SGPropertyNode_ptr treeRoot;
static std::unique_ptr<FGPropertyManager> manager;
static std::unique_ptr<FGFDMExec> exec;
static std::vector<SGPropertyNode*> nodes;
static double frameDt = 1.0 / 120.0;

extern "C" {

EMSCRIPTEN_KEEPALIVE int jsb_load(const char* root, const char* model) {
  try {
    nodes.clear();
    exec.reset();
    manager.reset();
    treeRoot = new SGPropertyNode;
    manager = std::make_unique<FGPropertyManager>(treeRoot->getNode("fdm/jsbsim", true));
    exec = std::make_unique<FGFDMExec>(manager.get());
    exec->SetDebugLevel(0);
    exec->SetRootDir(SGPath(root));
    exec->SetAircraftPath(SGPath("aircraft"));
    exec->SetEnginePath(SGPath("engine"));
    exec->SetSystemsPath(SGPath("systems"));
    bool ok = exec->LoadModel(std::string(model));
    exec->Setdt(frameDt);
    return ok ? 1 : 0;
  } catch (const std::exception& e) {
    emscripten_log(EM_LOG_ERROR, "jsb_load: %s", e.what());
    return 0;
  } catch (...) {
    return 0;
  }
}

EMSCRIPTEN_KEEPALIVE int jsb_prop(const char* name) {
  if (!exec) return -1;
  SGPropertyNode* n = exec->GetPropertyManager()->GetNode(std::string(name), true);
  if (!n) return -1;
  nodes.push_back(n);
  return (int)nodes.size() - 1;
}

EMSCRIPTEN_KEEPALIVE double jsb_get(int i) {
  return (i >= 0 && i < (int)nodes.size()) ? nodes[i]->getDoubleValue() : 0.0;
}

EMSCRIPTEN_KEEPALIVE void jsb_set(int i, double v) {
  if (i >= 0 && i < (int)nodes.size()) nodes[i]->setDoubleValue(v);
}

/** Read many handles at once into out[]. */
EMSCRIPTEN_KEEPALIVE void jsb_get_many(const int* idx, int n, double* out) {
  for (int k = 0; k < n; k++) out[k] = jsb_get(idx[k]);
}

EMSCRIPTEN_KEEPALIVE void jsb_set_dt(double dt) { frameDt = dt; if (exec) exec->Setdt(dt); }

/** Initial conditions: geodetic position (deg, ft MSL), true heading (deg), calibrated airspeed (kt). */
EMSCRIPTEN_KEEPALIVE int jsb_init(double lat, double lon, double altFt, double terrainFt, double hdg, double kcas, double pitchDeg) {
  if (!exec) return 0;
  try {
    auto ic = exec->GetIC();
    ic->SetTerrainElevationFtIC(terrainFt);
    ic->SetGeodLatitudeDegIC(lat);
    ic->SetLongitudeDegIC(lon);
    ic->SetAltitudeASLFtIC(altFt);
    ic->SetPsiDegIC(hdg);
    ic->SetThetaDegIC(pitchDeg);
    ic->SetPhiDegIC(0);
    ic->SetVcalibratedKtsIC(kcas);
    bool ok = exec->RunIC();
    exec->Setdt(frameDt);  // RunIC suspends integration; an exception would leave dt at 0.
    return ok ? 1 : 0;
  } catch (const std::exception& e) {
    exec->Setdt(frameDt);
    emscripten_log(EM_LOG_ERROR, "jsb_init: %s", e.what());
    return 0;
  } catch (...) {
    exec->Setdt(frameDt);
    return 0;
  }
}

/** Advance n frames of dt. Returns 0 if the sim stopped (e.g. terminated). */
EMSCRIPTEN_KEEPALIVE int jsb_run(int n) {
  if (!exec) return 0;
  try {
    for (int k = 0; k < n; k++) if (!exec->Run()) return 0;
    return 1;
  } catch (const std::exception& e) {
    emscripten_log(EM_LOG_ERROR, "jsb_run: %s", e.what());
    return 0;
  }
}

EMSCRIPTEN_KEEPALIVE double jsb_get_named(const char* name) {
  return exec ? exec->GetPropertyValue(std::string(name)) : 0.0;
}
EMSCRIPTEN_KEEPALIVE void jsb_set_named(const char* name, double v) {
  if (exec) exec->SetPropertyValue(std::string(name), v);
}

}
