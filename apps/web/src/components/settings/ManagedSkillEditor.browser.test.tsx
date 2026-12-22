import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ManagedSkillEditor } from "./ManagedSkillEditor";

it("edits and saves SKILL.md while preserving access to the file list", async () => {
  const manage = vi.fn(async () => ({}));
  await using screen = await render(
    <ManagedSkillEditor
      name="sample-skill"
      files={["SKILL.md", "references/example.md"]}
      text="Original skill instructions"
      busy={false}
      writable
      manage={manage}
    />,
  );
  await expect.element(screen.getByText("references/example.md")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await screen
    .getByRole("textbox", { name: "Skill instructions" })
    .fill("Updated skill instructions");
  await screen.getByRole("button", { name: "Save" }).click();
  expect(manage).toHaveBeenCalledWith({
    operation: "save",
    name: "sample-skill",
    text: "Updated skill instructions",
  });
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});
