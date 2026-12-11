import test from "node:test";
import assert from "node:assert/strict";
import {
  IDENTITY_TABS,
  isIdentityTab,
  visibleIdentityTabs,
  defaultIdentityTab,
  resolveIdentityTab,
  nextIdentityTab,
} from "../src/identityTabs.ts";

const signedIn = { signedIn: true, messenger: false };
const signedOut = { signedIn: false, messenger: false };
const messenger = { signedIn: true, messenger: true };
const messengerOut = { signedIn: false, messenger: true };

test("identityTabs: visible tabs per state, in tab order", () => {
  assert.deepEqual([...IDENTITY_TABS], ["profile", "access", "devices", "extra"]);
  assert.deepEqual(visibleIdentityTabs(signedIn), ["profile", "access", "devices", "extra"]);
  assert.deepEqual(visibleIdentityTabs(signedOut), ["access", "extra"]); // requirement 2
  assert.deepEqual(visibleIdentityTabs(messenger), ["profile", "access", "devices"]);
  assert.deepEqual(visibleIdentityTabs(messengerOut), ["access"]);
});

test("identityTabs: default tab", () => {
  assert.equal(defaultIdentityTab(signedIn), "profile");
  assert.equal(defaultIdentityTab(messenger), "profile");
  assert.equal(defaultIdentityTab(signedOut), "access");
  assert.equal(defaultIdentityTab(messengerOut), "access");
});

test("identityTabs: resolve keeps a visible tab, else falls back", () => {
  assert.equal(resolveIdentityTab("devices", signedIn), "devices");
  assert.equal(resolveIdentityTab("extra", signedOut), "extra");
  assert.equal(resolveIdentityTab("profile", signedOut), "access");
  assert.equal(resolveIdentityTab("devices", signedOut), "access");
  assert.equal(resolveIdentityTab("extra", messenger), "profile");
  assert.equal(resolveIdentityTab("extra", messengerOut), "access");
  for (const bad of [undefined, null, "foo", "", 1, { type: "click", target: {} }]) {
    assert.equal(isIdentityTab(bad), false);
    assert.equal(resolveIdentityTab(bad, signedIn), "profile");
    assert.equal(resolveIdentityTab(bad, signedOut), "access");
  }
});

test("identityTabs: arrow keys wrap over visible tabs only; Home/End; other keys ignored", () => {
  assert.equal(nextIdentityTab("profile", "ArrowRight", signedIn), "access");
  assert.equal(nextIdentityTab("extra", "ArrowRight", signedIn), "profile");
  assert.equal(nextIdentityTab("profile", "ArrowLeft", signedIn), "extra");
  assert.equal(nextIdentityTab("access", "ArrowRight", signedOut), "extra");
  assert.equal(nextIdentityTab("access", "ArrowLeft", signedOut), "extra");
  assert.equal(nextIdentityTab("devices", "ArrowRight", messenger), "profile");
  assert.equal(nextIdentityTab("access", "ArrowRight", messengerOut), "access");
  assert.equal(nextIdentityTab("devices", "Home", signedIn), "profile");
  assert.equal(nextIdentityTab("profile", "End", signedIn), "extra");
  assert.equal(nextIdentityTab("profile", "End", messenger), "devices");
  for (const key of ["ArrowUp", "ArrowDown", "Enter", " ", "Tab", "a"]) {
    assert.equal(nextIdentityTab("access", key, signedIn), null);
  }
});
