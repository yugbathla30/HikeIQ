import { useEffect } from 'react';
import { Link } from 'wouter';
import { useTitle } from '../lib/useTitle';

export default function Method() {
  useTitle('How HikeIQ works out its figures');
  useEffect(() => {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <main id="main" className="method">
      <h1>How the figures are worked out</h1>
      <p className="lead">
        Everything comes from the line in your file and the heights along it. HikeIQ knows nothing about the path
        itself: its surface, how exposed it is, or whether it is open.
      </p>

      <h2 id="time">Walking time</h2>
      <p>
        The time comes from the formula Swiss hiking routes are timed with, as swisstopo publishes it in its{' '}
        <a href="https://github.com/geoadmin/web-mapviewer">map viewer</a>. It gives minutes for a kilometre at each
        slope: about 14 on the flat, 20 at a 10&nbsp;% climb and 40 at 25&nbsp;%. HikeIQ applies it to every few metres
        of the profile and adds the parts up.
      </p>
      <p>
        Between 25 and 40&nbsp;% the formula is stretched past its official range. Beyond 40&nbsp;% it becomes a
        straight line, and hands are often needed there, so allow more time. Breaks are never part of a walking time.
        You add them under “Your day”.
      </p>

      <h2 id="ascent">Ascent, descent and climbs</h2>
      <p>
        Recorded heights jump by a few metres from one second to the next. Adding up every small rise would give a flat
        walk hundreds of metres of climbing. HikeIQ smooths the profile over about 30 metres of path and counts a rise
        or a dip once it passes 5 metres. Other apps draw that line elsewhere, so their totals differ, often by a tenth.
      </p>
      <p>
        A climb is a rise of 40 metres or more that averages at least 3&nbsp;%. Small dips on the way up do not split
        it, but a long climb is cut in two where it turns clearly steeper. Slope is measured along the path over 100
        metres.
      </p>

      <h2 id="effort">Effort</h2>
      <p>
        The rating is the one{' '}
        <a href="https://www.nps.gov/shen/planyourvisit/how-to-determine-hiking-difficulty.htm">
          Shenandoah National Park
        </a>{' '}
        uses: the square root of twice the ascent in feet times the distance in miles.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Points</th>
            <th scope="col">HikeIQ says</th>
            <th scope="col">The park says</th>
          </tr>
        </thead>
        <tbody>
          {[
            ['Under 50', 'Easy', 'Easiest'],
            ['50 to 99', 'Moderate', 'Moderate'],
            ['100 to 149', 'Demanding', 'Moderately strenuous'],
            ['150 to 199', 'Strenuous', 'Strenuous'],
            ['200 and over', 'Very strenuous', 'Very strenuous'],
          ].map(([points, ours, theirs]) => (
            <tr key={points}>
              <td>{points}</td>
              <td>{ours}</td>
              <td>{theirs}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        The park calls its own formula imperfect, because it misses short, steep trails. It is not an alpine grade. An
        easy rating can still lead across a ledge.
      </p>

      <h2 id="heights">Heights</h2>
      <p>
        If your file has heights, HikeIQ uses them. If not, it reads them from the{' '}
        <a href="https://registry.opendata.aws/copernicus-dem/">Copernicus elevation model</a>, which has one value for
        every 30 metres of ground, or 90 metres in the few countries left out of the finer set. The model includes
        treetops and roofs, and it rounds off narrow ridges and gorges.
      </p>

      <h2 id="daylight">Daylight and weather</h2>
      <p>
        Sunrise and sunset are computed for the start of the route and a flat horizon. In a valley the sun is gone
        earlier. The weather is the <a href="https://open-meteo.com/">Open-Meteo</a> forecast for the route’s highest
        point. It does not replace a mountain weather report.
      </p>

      <h2 id="energy">Energy and water</h2>
      <p>
        Energy follows the load-carriage equation of Pandolf, Givoni and Goldman from 1977, for your weight, your pack
        and your speed on each slope. The equation does not cover walking downhill, so descents count as level ground.
        Water is half a litre for each hour of walking, rounded up. Heat, altitude and your own needs change both.
      </p>

      <h2 id="files">Your files</h2>
      <p>
        The server reads a file in memory, sends back the figures and keeps nothing. Routes you open are stored in your
        browser, on this device. The map, the relief and the forecast come from other services, which see your address
        and the area you look at.
      </p>

      <p>
        <Link href="/" className="btn btn--primary">
          Open a route
        </Link>
      </p>
    </main>
  );
}
