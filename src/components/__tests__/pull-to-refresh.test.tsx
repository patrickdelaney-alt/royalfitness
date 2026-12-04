import { act, render, screen } from "@testing-library/react";
import PullToRefresh from "@/components/pull-to-refresh";

jest.mock("@/lib/haptics", () => ({ lightImpact: jest.fn(() => Promise.resolve()) }));
import { lightImpact } from "@/lib/haptics";

function touch(type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true }) as Event & { touches: unknown };
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  act(() => {
    window.dispatchEvent(event);
  });
}

function pull(distance: number, dx = 0) {
  touch("touchstart", 100, 100);
  touch("touchmove", 100 + dx, 100 + distance);
  touch("touchend", 0, 0);
}

describe("PullToRefresh", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, "scrollY", { value: 0, writable: true, configurable: true });
    document.body.style.overflow = "";
  });

  it("refreshes after a long enough pull from the top, with one haptic tap", () => {
    const onRefresh = jest.fn(() => Promise.resolve());
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(200);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(lightImpact).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status", { name: "Refreshing feed" })).toBeTruthy();
  });

  it("does nothing for a short pull", () => {
    const onRefresh = jest.fn(() => Promise.resolve());
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(60);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores pulls when the page is scrolled down", () => {
    window.scrollY = 300;
    const onRefresh = jest.fn(() => Promise.resolve());
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(200);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores mostly sideways swipes", () => {
    const onRefresh = jest.fn(() => Promise.resolve());
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(150, 250);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("ignores pulls while a modal has locked scrolling", () => {
    document.body.style.overflow = "hidden";
    const onRefresh = jest.fn(() => Promise.resolve());
    render(<PullToRefresh onRefresh={onRefresh} />);
    pull(200);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
