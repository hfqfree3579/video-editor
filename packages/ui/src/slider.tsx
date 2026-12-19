import * as SliderPrimitive from '@radix-ui/react-slider';
import type { ComponentProps, ReactElement } from 'react';
import { cn } from './lib/utils.js';

export function Slider({
  className,
  ...rest
}: ComponentProps<typeof SliderPrimitive.Root>): ReactElement {
  return (
    <SliderPrimitive.Root
      className={cn('relative flex h-5 w-full touch-none select-none items-center', className)}
      {...rest}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-zinc-700">
        <SliderPrimitive.Range className="absolute h-full bg-blue-500" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="block h-4 w-4 rounded-full border border-blue-400 bg-white shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
    </SliderPrimitive.Root>
  );
}
