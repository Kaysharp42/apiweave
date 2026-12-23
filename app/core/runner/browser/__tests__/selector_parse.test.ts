import { describe, expect, it } from "vitest"
import { recordedFrame } from "../selector_parse"

describe("recordedFrame", () => {
  it.each<[string, string | null]>([
    ['internal:role=button[name="Save"i]', ""],
    ["#save", ""],
    ['iframe[name="pay"] >> internal:control=enter-frame >> button', 'iframe[name="pay"]'],
    ['iframe[title="embedded"] >> internal:control=enter-frame >> button', 'iframe[title="embedded"]'],
    ["#pay >> internal:control=enter-frame >> button", "#pay"],
    ["iframe >> internal:control=enter-frame >> button", null],
    ["iframe:nth-of-type(2) >> internal:control=enter-frame >> button", null],
    ['iframe[name="_r_1a2b_"] >> internal:control=enter-frame >> button', null],
    ['iframe[name="j_idt12"] >> internal:control=enter-frame >> button', null],
    ["#j_idt12 >> internal:control=enter-frame >> button", null],
    [
      'iframe[name="outer"] >> internal:control=enter-frame >> iframe[name="inner"] >> internal:control=enter-frame >> button',
      null,
    ],
    ['internal:text="open >> internal:control=enter-frame', null],
  ])("%s", (selector, expected) => {
    expect(recordedFrame(selector)).toBe(expected)
  })
})
