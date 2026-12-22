import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { BotPageDialog } from "./BotPageDialog";

it("leaves the composer's keys alone, ignores a click already on its way, then answers once", async () => {
  const onAnswer = vi.fn(async () => {});
  const onSilence = vi.fn(async () => {});
  using clock = vi.spyOn(Date, "now").mockReturnValue(0);
  const composer = <textarea key="composer" aria-label="Composer" />;
  await using screen = await render(composer);
  const typed = screen.getByRole("textbox", { name: "Composer" });
  await userEvent.type(typed, "hel");

  await screen.rerender([
    composer,
    <BotPageDialog
      key="page"
      open={{
        bot: "Deploys",
        page: {
          at: "2026-09-13T07:00:00.000Z",
          question: "Stop the deploy?",
          why: "Errors rise",
          ifNoAnswer: "I stop it",
          answerBy: "2026-09-13T08:00:00.000Z",
          choices: ["Stop it", "Keep going"],
        },
      }}
      more={0}
      canAnswer
      onAnswer={onAnswer}
      onSilence={onSilence}
      onOpen={() => {}}
    />,
  ]);
  await expect.element(page.getByText("Stop the deploy?")).toBeVisible();
  await userEvent.keyboard("lo{Enter}{Escape} ");
  await expect.element(typed).toHaveValue("hello\n ");
  await page.getByRole("button", { name: "Stop it" }).click();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect.element(page.getByText("Stop the deploy?")).toBeVisible();
  expect(onAnswer).not.toHaveBeenCalled();
  expect(onSilence).not.toHaveBeenCalled();

  clock.mockReturnValue(60_000);
  await page.getByRole("button", { name: "Stop it" }).click();
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith("Stop it");
});
