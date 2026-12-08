import { describe, expect, test } from "bun:test"
import { homeFooterVersion, homeFooterVisibility } from "../../src/feature-plugins/home/footer"

describe("home footer visibility", () => {
  test("keeps failure labels readable at the minimum supported width", () => {
    expect(homeFooterVisibility(44)).toEqual({ mcpCommand: false, pluginCommand: false, version: false })
  })

  test("adds secondary hints as space becomes available", () => {
    expect(homeFooterVisibility(64)).toEqual({ mcpCommand: true, pluginCommand: false, version: true })
    expect(homeFooterVisibility(80)).toEqual({ mcpCommand: true, pluginCommand: true, version: true })
  })
})

describe("home footer version", () => {
  test("formats the alyxandraio fork version label", () => {
    expect(homeFooterVersion("2.4.6-alyxandraio-fork")).toBe("2.4.6 (alyxandraio fork)")
    expect(homeFooterVersion("2.4.6")).toBe("2.4.6")
  })
})
