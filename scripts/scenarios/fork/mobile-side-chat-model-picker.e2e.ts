import { expect } from "e2e";

import { IOS, test } from "../t3-mobile.ts";

test(
  "Changing a side chat's model keeps that chat open through rapid taps",
  IOS,
  async ({ t3, app, screen, device }) => {
    const project = await t3.project("Picker project");
    await t3.thread({
      project,
      title: "Picker parent",
      messages: ["Prepare a thread"],
      model: "multi-turn",
    });
    await t3.open();

    await screen.getByText("Picker parent", { exact: true }).first().tap();
    const parentModel = screen.getByLabel(/^Model and reasoning settings, Multi turn/);
    await expect(parentModel).toBeVisible();
    await screen.getByLabel("More actions", { exact: true }).tap();
    await screen.getByText("New side chat", { exact: true }).tap();

    const sideChat = screen.getByText("Side chat", { exact: true });
    await expect(sideChat).toBeVisible();
    const modelChip = screen.getByLabel(/^Model and reasoning settings/);
    await modelChip.doubleTap();
    const showcase = screen.getByLabel(/^Showcase(?:,|$)/);
    await showcase.doubleTap();

    const sideModel = screen.getByLabel(/^Model and reasoning settings, Showcase/);
    await expect(sideChat).toBeVisible();
    await expect(sideModel).toBeVisible();
    await sideModel.tap();
    await showcase.tap();
    await expect(sideChat).toBeVisible();
    await expect(sideModel).toBeVisible();
    await app.screenshot("side-chat-model-selected");

    await device.back();
    await expect(parentModel).toBeVisible();
  },
);
