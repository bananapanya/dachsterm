import type { District } from './mazes';
import { TILE } from './walls';

// Little shopfronts sit inside solid islands, clear of intersections and treats.
const places: Record<District, [number, number][]> = {
  bakery: [
    [4.5, 3],
    [13.5, 3],
    [9, 9],
  ],
  glasshouse: [
    [4.5, 3],
    [15.5, 3],
    [4.5, 11],
    [15.5, 11],
  ],
  market: [
    [3, 5],
    [14, 8],
    [3.5, 11],
  ],
  harbor: [
    [4.5, 3],
    [18.5, 3],
    [4.5, 11],
    [17, 11],
  ],
  beacon: [
    [4.5, 3],
    [19.5, 3],
    [9, 6],
    [16, 12],
    [4.5, 15],
  ],
};
function Landmark({ district }: { district: District }) {
  switch (district) {
    case 'bakery':
      return (
        <>
          <path className="scent-building" d="M-20 -4h40v15h-40z" />
          <path d="M-24 -4l5 -9h38l5 9z" className="scent-roof" />
          <path
            className="scent-trim"
            d="m-11 -12 -2 7m9 -7 -1 7m8 -7 1 7m7 -7 2 7M-20 -3v2q3 3 5 0 3 3 6 0 3 3 6 0 3 3 6 0 3 3 6 0 3 3 6 0 3 3 5 0"
          />
          <path className="scent-glass" d="M-16 2h12v6h-12zm15 0h6v9h-6zm9 0h8v6H8z" />
        </>
      );
    case 'glasshouse':
      return (
        <>
          <path className="scent-glass" d="M-22 11V-3l7 -8h7l8 -6 8 6h7l7 8v14z" />
          <path
            className="scent-trim"
            d="M-22 -3h44m-36 -8v22m7 -22 -2 8v14m18 0V-3l-2 -8m8 0v22M-5 11V1q5 -6 10 0v10"
          />
        </>
      );
    case 'market':
      return (
        <>
          <path className="scent-building" d="M-20 -5h40v3h-2v12h-36V-2h-2z" />
          <path className="scent-roof" d="m-23 -4 5 -9h36l5 9z" />
          <path
            className="scent-trim"
            d="m-11 -12 -2 7m9 -7 -1 7m8 -7 1 7m7 -7 2 7m-34 9h39m-33 4h27"
          />
          <g className="scent-glass">
            <circle cx="-12" cy="1" r="2.2" />
            <circle cx="-6" cy="1" r="2.2" />
            <circle cx="7" cy="1" r="2.2" />
            <circle cx="13" cy="1" r="2.2" />
          </g>
        </>
      );
    case 'harbor':
      return (
        <>
          <path className="scent-roof" d="M-17 3 -1 -13V3zm19 -13 11 13H2z" />
          <path className="scent-building" d="M-22 5h44l-7 6h-29z" />
          <path className="scent-trim" d="M0 -16v21m-19 8q4 -2 7 0t7 0t7 0t7 0t7 0" />
        </>
      );
    case 'beacon':
      return (
        <>
          <path className="scent-glass" d="M-5 -8H5l3 18h-16z" />
          <path className="scent-roof" d="m-7 -11 7 -6 7 6zM-6 -7H6v2H-6zm0 8 12 -3 1 5 -14 3z" />
          <path
            className="scent-trim"
            d="M-4 -10v3m8 -3v3m-20 19q4 -3 8 -1t8 0t8 0t8 0m-6 -21 8 -2m-28 2 -8 -2"
          />
        </>
      );
  }
}
export function Landmarks({ district }: { district: District }) {
  return (
    <g className="scent-landmarks">
      {places[district].map(([x, y], i) => (
        <g key={i} transform={`translate(${x * TILE} ${y * TILE})`}>
          {i % 3 === 1 ? (
            <>
              <path className="scent-building" d="M-18 5h36l-3 7h-30z" />
              <path
                className="scent-trim"
                d="M-13 5v-9l-3 -2m13 11v-14l-3 3m12 11v-9l3 -3m5 12v-12"
              />
              <g className="scent-roof">
                <circle cx="-13" cy="-5" r="3" />
                <circle cx="-3" cy="-10" r="3" />
                <circle cx="6" cy="-5" r="3" />
                <circle cx="14" cy="-8" r="3" />
              </g>
            </>
          ) : (
            <Landmark district={district} />
          )}
        </g>
      ))}
    </g>
  );
}
