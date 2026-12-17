// Tests the actual dependency implementation against minimal React value types.
// Device startup, JNI and Fabric integration require a separate Android build.
#include "RNSScreenRemovalListener.h"
#include <atomic>
#include <cassert>
#include <future>
#include <iostream>
#include <memory>
#include <thread>

using namespace facebook::react;

static ShadowViewMutation removal(int tag = 42) {
  return {ShadowViewMutation::Type::Remove, {"RNSScreen", tag}};
}

static auto pull(RNSScreenRemovalListener &listener,
                 ShadowViewMutationList mutations = {removal()}) {
  return listener.pullTransaction(7, 12, {99}, std::move(mutations));
}

int main() {
  RNSScreenRemovalListener listener;
  auto untouched = pull(listener);
  assert(untouched && untouched->surfaceId == 7 && untouched->number == 12);
  assert(untouched->telemetry.value == 99 && untouched->mutations.size() == 1);
  assert(untouched->mutations[0].oldChildShadowView.tag == 42);
  std::cout << "PASS disarmed transaction passes through\n";

  int calls = 0;
  auto first = listener.setListener([&](int tag) { assert(tag == 42); ++calls; });
  auto result = pull(listener, {removal(), {ShadowViewMutation::Type::Insert,
      {"RNSScreen", 3}}, {ShadowViewMutation::Type::Remove, {"View", 4}},
      {ShadowViewMutation::Type::Remove, {nullptr, 5}}});
  assert(calls == 1 && result->mutations.size() == 4);
  listener.clearListener(first);
  pull(listener);
  assert(calls == 1);
  std::cout << "PASS only screen removals notify; clearing disarms\n";

  auto owner = std::make_shared<int>(0);
  std::weak_ptr<int> weak = owner;
  auto second = listener.setListener([owner](int) { ++*owner; });
  owner.reset();
  listener.clearListener(first);
  pull(listener);
  assert(!weak.expired() && *weak.lock() == 1);
  listener.clearListener(second);
  assert(weak.expired());
  std::cout << "PASS stale teardown preserves newer callback and releases ownership\n";

  std::promise<void> entered, resume;
  auto release = resume.get_future().share();
  owner = std::make_shared<int>(0);
  weak = owner;
  auto inflight = listener.setListener([owner, &entered, release](int) {
    entered.set_value();
    release.wait();
    ++*owner;
  });
  owner.reset();
  std::thread dispatch([&] { pull(listener); });
  entered.get_future().wait();
  listener.clearListener(inflight);
  assert(!weak.expired());
  resume.set_value();
  dispatch.join();
  assert(weak.expired());
  std::cout << "PASS callback snapshot survives concurrent teardown\n";

  auto reentrant = listener.setListener([&listener](int) {
    auto token = listener.setListener([](int) {});
    listener.clearListener(token);
  });
  pull(listener);
  listener.clearListener(reentrant);
  std::cout << "PASS callback reentry does not deadlock\n";

  std::atomic<int> concurrentCalls{0};
  auto installs = [&] {
    for (int i = 0; i < 12000; ++i) {
      auto token = listener.setListener([&](int) { ++concurrentCalls; });
      if (i % 2 == 0) std::this_thread::yield();
      listener.clearListener(token);
    }
  };
  std::thread a(installs), b(installs), c([&] {
    for (int i = 0; i < 12000; ++i) {
      auto transaction = pull(listener);
      assert(transaction && transaction->mutations.size() == 1);
    }
  });
  a.join(); b.join(); c.join();
  auto finalToken = listener.setListener([&](int) { ++concurrentCalls; });
  auto before = concurrentCalls.load();
  pull(listener);
  assert(concurrentCalls.load() == before + 1);
  listener.clearListener(finalToken);
  std::cout << "PASS concurrent install/clear/dispatch stress (36000 operations)\n";
}
