/* Native unit tests; does not build, sign or publish the application. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const dependency = path.dirname(require.resolve('react-native-screens/package.json'));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-listener-test-'));
const common = `#pragma once
#include <cstring>
#include <functional>
#include <memory>
#include <optional>
#include <vector>
namespace facebook::react {
using SurfaceId = int;
struct TransactionTelemetry { int value; };
struct ShadowView { const char *componentName; int tag; };
struct ShadowViewMutation {
  enum class Type { Insert, Remove };
  Type type;
  ShadowView oldChildShadowView;
};
using ShadowViewMutationList = std::vector<ShadowViewMutation>;
struct MountingTransaction {
  using Number = int;
  int surfaceId;
  Number number;
  ShadowViewMutationList mutations;
  TransactionTelemetry telemetry;
};
struct MountingOverrideDelegate {
  virtual ~MountingOverrideDelegate() = default;
  virtual bool shouldOverridePullTransaction() const = 0;
  virtual std::optional<MountingTransaction> pullTransaction(
      SurfaceId, MountingTransaction::Number, const TransactionTelemetry &,
      ShadowViewMutationList) const = 0;
};
}
`;
function run(command, args) {
  const result = spawnSync(command, args, {encoding: 'utf8', timeout: 60000});
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}

try {
  fs.writeFileSync(path.join(temporary, 'types.h'), common);
  for (const header of [
    'react/renderer/componentregistry/ComponentDescriptorFactory.h',
    'react/renderer/mounting/MountingOverrideDelegate.h',
    'react/renderer/mounting/ShadowView.h',
    'react/renderer/mounting/ShadowViewMutation.h',
  ]) {
    const target = path.join(temporary, header);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, '#include "types.h"\n');
  }
  const sanitizer = process.env.LISTENER_SANITIZER || 'address,undefined';
  const executable = path.join(temporary, 'test');
  run(process.env.CXX || 'clang++', [
    '-std=c++20', '-pthread', '-g', '-O1', `-fsanitize=${sanitizer}`,
    '-fno-omit-frame-pointer', '-Wall', '-Wextra', '-Werror',
    '-I', temporary, '-I', path.join(dependency, 'cpp'),
    path.join(__dirname, 'native/screens-removal-listener.cpp'),
    path.join(dependency, 'cpp/RNSScreenRemovalListener.cpp'),
    '-o', executable,
  ]);
  run(executable, []);
  console.log(`Native listener tests passed (${sanitizer}). JNI/device integration remains untested.`);
} finally {
  fs.rmSync(temporary, {recursive: true, force: true});
}
