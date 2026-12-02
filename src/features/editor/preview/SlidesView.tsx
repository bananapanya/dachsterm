import { useEffect, useState, type CSSProperties } from 'react';
import { tr } from '../../../lib/i18n';
import { FileTabBar } from '../TextDocument';
import { readSlides, type Slide, type SlideBlock } from './slidesModel';
import type { ViewerProps } from './viewer';
import './preview.css';

function Block({ block }: { block: SlideBlock }) {
  if (block.kind === 'image') return <img src={block.source} alt={block.label} loading="lazy" />;
  if (block.kind === 'table')
    return (
      <table className="preview-slide-table">
        <tbody>
          {block.rows.map((row, at) => (
            <tr key={at}>
              {row.map((cell, column) => (
                <td key={column}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <p className="preview-slide-line" style={{ '--slide-level': block.level } as CSSProperties}>
      {block.text}
    </p>
  );
}

/** A presentation's text and pictures, slide by slide. It does not lay a slide out as designed. */
export default function SlidesView({ bytes, path, actions, fail }: ViewerProps) {
  const [slides, setSlides] = useState<Slide[] | null>(null);
  useEffect(() => {
    let alive = true;
    readSlides(bytes).then(
      (read) => {
        if (alive) setSlides(read);
      },
      () => {
        if (alive) fail(tr('editor.slidesView.couldNotReadPresentation'));
      },
    );
    return () => {
      alive = false;
    };
  }, [bytes, fail]);
  if (!slides)
    return (
      <div className="editor-loading" role="status">
        {tr('editor.slidesView.openingPresentation')}
      </div>
    );
  return (
    <>
      <FileTabBar path={path}>
        <span className="preview-count">
          {tr('editor.slidesView.slideCount', { count: slides.length })}
        </span>
        {actions}
      </FileTabBar>
      <div className="preview-flow preview-slides">
        {slides.map((slide, index) => (
          <section
            key={index}
            className="preview-slide"
            aria-label={tr('editor.slidesView.slide', { number: index + 1 })}
          >
            <header>
              <span className="preview-slide-number">{index + 1}</span>
              <h3>{slide.title || tr('editor.slidesView.untitled')}</h3>
            </header>
            {slide.blocks.map((block, at) => (
              <Block key={at} block={block} />
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
