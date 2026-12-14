import { useSettingsExtraT } from "../i18n/catalogs/settings-extra.ts";
import { Button, SettingRow } from "@doriface/ui";
import { selectMembership, useBrowserMembership, useHeldMeshes } from "../mesh/membership-state.ts";

/**
 * The meshes this browser is a member of, when there is more than one (#2861): each with what it knows this browser as,
 * and the one in view marked. Showing another puts its machines, its device row and its Leave in front.
 */
export function MeshPicker() {
  const st = useSettingsExtraT();
  const meshes = useHeldMeshes();
  const shown = useBrowserMembership();
  if (meshes.length < 2) return null;
  return (
    <ul aria-label={st("mesh-picker.meshes")} className="flex flex-col divide-y divide-border">
      {meshes.map(({ slot, view }) => (
        <li key={slot}>
          <SettingRow
            inline
            className="border-b-0"
            title={
              <span className="min-w-0 [overflow-wrap:anywhere]">{st("mesh-picker.mesh", { mesh: view.mesh })}</span>
            }
            description={
              view.phase === "removed"
                ? st("mesh-picker.this-browser-was-removed-from-this-mesh")
                : st("mesh-picker.machines-as", {
                    length: view.machines.length,
                    value2: view.self?.name ?? st("mesh-picker.this-browser"),
                  })
            }
            control={
              view.mesh === shown.mesh ? (
                <span className="text-sm text-muted-foreground">{st("mesh-picker.in-view")}</span>
              ) : (
                <Button size="sm" onClick={() => void selectMembership(slot)}>
                  {st("mesh-picker.show")}
                </Button>
              )
            }
          />
        </li>
      ))}
    </ul>
  );
}
