import * as ProgressPrimitive from '@radix-ui/react-progress';
import type { ComponentProps, ReactElement } from 'react';
import { cn } from './lib/utils.js';

export interface ProgressProps extends ComponentProps<typeof ProgressPrimitive.Root> {
  /** 0~1；null 表示进度未知（显示为 0，不伪造进度）。 */
  value: number | null;
}

export function Progress({ value, className, ...rest }: ProgressProps): ReactElement {
  const percent = value === null ? 0 : Math.min(100, Math.max(0, Math.round(value * 100)));
  return (
    <ProgressPrimitive.Root
      className={cn('relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-800', className)}
      value={percent}
      {...rest}
    >
      <ProgressPrimitive.Indicator
        className="h-full bg-blue-500 transition-[width] duration-150"
        style={{ width: `${percent}%` }}
      />
    </ProgressPrimitive.Root>
  );
}
