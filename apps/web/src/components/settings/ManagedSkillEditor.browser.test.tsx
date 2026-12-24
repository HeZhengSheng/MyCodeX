import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ManagedSkillEditor } from "./ManagedSkillEditor";

it("edits and saves SKILL.md while preserving access to the file list", async () => {
  const manage = vi.fn(async () => ({}));
  const onDirtyChange = vi.fn();
  await using screen = await render(
    <ManagedSkillEditor
      name="sample-skill"
      files={["SKILL.md", "references/example.md"]}
      text="Original skill instructions"
      busy={false}
      writable
      manage={manage}
      onDirtyChange={onDirtyChange}
    />,
  );
  await expect.element(screen.getByText("references/example.md")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Discard changes" }))
    .not.toBeInTheDocument();

  const textbox = screen.getByRole("textbox", { name: "Skill instructions" });
  await textbox.fill("Draft edit to discard");
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  await expect.element(screen.getByRole("button", { name: "Discard changes" })).toBeVisible();

  await screen.getByRole("button", { name: "Discard changes" }).click();
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  await expect.element(textbox).toHaveValue("Original skill instructions");
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Discard changes" }))
    .not.toBeInTheDocument();

  await textbox.fill("Updated skill instructions");
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  await screen.getByRole("button", { name: "Save" }).click();
  expect(manage).toHaveBeenCalledWith({
    operation: "save",
    name: "sample-skill",
    text: "Updated skill instructions",
  });
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  await expect.element(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});
