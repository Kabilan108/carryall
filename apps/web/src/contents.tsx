import type { Chosen } from "@carryall/client/state/app";
import { plural } from "@carryall/client/view/days";
import { nameOf } from "@carryall/client/view/files";
import { sizeLabel } from "@carryall/client/view/sizes";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { File, Folder } from "lucide-react";
import type { ReactNode } from "react";

import { useApp } from "./hooks.ts";
import { Picture } from "./picture.tsx";

const box = "h-[168px] w-full";

export const ContentsList = ({ item, version }: Chosen): ReactNode => {
  const contents = useAtomValue(
    useApp().contentsOf({ id: item.id, number: version.number })
  );

  if (AsyncResult.isFailure(contents)) {
    return <Picture className={box} item={item} version={version} />;
  }

  const { entries, total } = AsyncResult.getOrElse(contents, () => ({
    entries: [],
    total: null,
  }));

  return (
    <div
      aria-label={`In ${nameOf(item, version)}`}
      className={`${box} bg-well scroll-thin overflow-y-auto overscroll-contain rounded-md px-3 py-2`}
      data-scrolls
      role="region"
    >
      <p className="text-note text-dim">
        {total === null ? "Loading" : plural(total, "item")}
      </p>
      <ul>
        {entries.map(({ folder, name, size }) => {
          const Icon = folder ? Folder : File;

          return (
            <li className="flex h-7 items-center gap-2" key={name}>
              <Icon
                aria-label={folder ? "Folder" : "File"}
                className="text-dim size-4 shrink-0"
                strokeWidth={1.75}
              />
              <span className="min-w-0 flex-1 truncate" title={name}>
                {name}
              </span>
              <small className="text-note text-dim shrink-0">
                {sizeLabel(size)}
              </small>
            </li>
          );
        })}
      </ul>
      {total !== null && total > entries.length && (
        <p className="text-note text-dim py-1">
          and {total - entries.length} more
        </p>
      )}
    </div>
  );
};
