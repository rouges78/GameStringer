'use client';

import { motion } from 'framer-motion';
import { Image as ImageIcon } from 'lucide-react';

interface Screenshot {
  id?: number;
  path_thumbnail: string;
  path_full: string;
}

interface ScreenshotGalleryProps {
  screenshots: Screenshot[];
  onScreenshotClick: (index: number) => void;
}

/** Una grande e quattro piccole: riempiono la colonna senza barra di scorrimento. */
const TILES = 5;

export function ScreenshotGallery({ screenshots, onScreenshotClick }: ScreenshotGalleryProps) {
  if (!screenshots || screenshots.length === 0) return null;

  const mosaic = screenshots.length >= TILES;
  const shown = screenshots.slice(0, mosaic ? TILES : 4);
  const hidden = screenshots.length - shown.length;

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
      <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-noir-200">
        <ImageIcon className="h-4 w-4 text-noir-400" aria-hidden="true" /> Screenshot
        <span className="font-normal text-noir-400">{screenshots.length}</span>
      </h2>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {shown.map((screenshot, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onScreenshotClick(index)}
            aria-label={`Screenshot ${index + 1}/${screenshots.length}`}
            className={`group relative aspect-video overflow-hidden rounded-lg bg-noir-900 ring-1 ring-white/10 transition-shadow hover:ring-2 hover:ring-rouge-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rouge-300 ${mosaic && index === 0 ? 'col-span-2 row-span-2' : ''}`}
          >
            <img src={screenshot.path_full || screenshot.path_thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
            {hidden > 0 && index === shown.length - 1 && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-xl font-bold text-white transition-colors group-hover:bg-black/40">+{hidden}</span>
            )}
          </button>
        ))}
      </div>
    </motion.div>
  );
}
