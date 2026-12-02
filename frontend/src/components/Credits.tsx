/** Data and artwork credits, and a short plain note on where location goes. */
import type { ReactNode } from 'react';
import { credits } from '../art/manifest';

export const OPEN_METEO_URL = 'https://open-meteo.com/';
export const CC_BY_URL = 'https://creativecommons.org/licenses/by/4.0/';
const CAMS_URL = 'https://atmosphere.copernicus.eu/';

/** Every external link opens without handing over this page or its address. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function Credits() {
  return (
    <div className="atm-credits">
      <h2>Credits</h2>
      <p>
        <ExternalLink href={OPEN_METEO_URL}>Weather data by Open-Meteo.com</ExternalLink>, under the{' '}
        <ExternalLink href={CC_BY_URL}>CC BY 4.0 licence</ExternalLink>. Atmos rounds and converts the values for
        display.
      </p>
      <p>
        Air quality contains modified Copernicus Atmosphere Monitoring Service information (CAMS European air quality
        forecasts, ENSEMBLE data, and CAMS global forecasts), served by Open-Meteo. See{' '}
        <ExternalLink href={CAMS_URL}>atmosphere.copernicus.eu</ExternalLink>.
      </p>
      {credits.length > 0 ? (
        <ul>
          {credits.map((credit) => (
            <li key={credit.file}>
              Art “{credit.file}” made with {credit.madeWith} ({credit.terms}). {credit.credit === 'None' ? '' : credit.credit}
            </li>
          ))}
        </ul>
      ) : (
        <p>The girl and puppy are original placeholder drawings made for Atmos, shown until approved painted art replaces them.</p>
      )}

      <h2>Privacy</h2>
      <p>Your location is rounded to about 11 km before it reaches our server.</p>
      <p>
        To show a place name, your device’s exact location is sent from your browser to BigDataCloud. That happens only
        when you use your device location.
      </p>
      <p>Saved places and settings stay on this device.</p>
    </div>
  );
}
