import { ArrowLeftRight, Download, FileSpreadsheet, LoaderCircle, Pencil, Printer, Repeat2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { DayPlan, useDay } from '../components/DayPlan';
import { Profile } from '../components/Profile';
import { RouteCard } from '../components/RouteCard';
import { Climbs, Effort, Facts, FoodAndWater, Notices, Steepness } from '../components/RouteFacts';
import { RouteMap, type Range } from '../components/RouteMap';
import { Segments } from '../components/Segments';
import { Sign } from '../components/Sign';
import { analyseFile, getTrail, reversed, ServiceError, thereAndBack } from '../lib/api';
import { createCursor } from '../lib/cursor';
import { download, fileName, toCsv, toGpx } from '../lib/exporters';
import { shapeName } from '../lib/format';
import { loadRoute, saveRoute, type SavedRoute } from '../lib/library';
import { makePlan, parseClock, pickPace } from '../lib/plan';
import { useSettings, type Pace } from '../lib/settings';
import type { Analysis } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { NotFound } from './NotFound';

type State = { route: Analysis; saved?: SavedRoute } | 'loading' | 'missing' | { failed: string };

export default function RoutePage({ slug, id }: { slug?: string; id?: string }) {
  const [state, setState] = useState<State>('loading');

  const load = useCallback(() => {
    setState('loading');
    const found = slug
      ? getTrail(slug).then((route) => ({ route }))
      : loadRoute(id!).then((saved) => (saved ? { route: saved.route, saved } : 'missing'));
    found.then(setState, (error) =>
      setState({ failed: error instanceof ServiceError ? error.message : 'The route did not load.' }),
    );
  }, [slug, id]);
  useEffect(load, [load]);

  if (state === 'loading') return <Waiting />;
  if (state === 'missing') {
    return (
      <NotFound
        title="This route is not in this browser"
        text="Opened routes are kept only in the browser that opened them. Open the GPX file here to see it."
      />
    );
  }
  if ('failed' in state) {
    return (
      <main id="main" className="missing">
        <h1>The route did not load</h1>
        <p className="lead">{state.failed}</p>
        <button type="button" className="btn btn--primary" onClick={load}>
          Try again
        </button>
      </main>
    );
  }
  return (
    <Loaded route={state.route} saved={state.saved} onChange={(saved) => setState({ route: saved.route, saved })} />
  );
}

function Waiting() {
  return (
    <main id="main" className="route" aria-busy="true">
      <div className="route__panel">
        <div className="wait wait--title" />
        <div className="wait wait--sign" />
        <div className="wait wait--facts" />
      </div>
      <div className="route__view">
        <div className="map" />
      </div>
    </main>
  );
}

function Loaded({
  route,
  saved,
  onChange,
}: {
  route: Analysis;
  saved?: SavedRoute;
  onChange: (saved: SavedRoute) => void;
}) {
  const [settings] = useSettings();
  const { units } = settings;
  const [, navigate] = useLocation();
  const [range, setRange] = useState<Range | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const cursor = useMemo(createCursor, [route.points]);
  const plan = useMemo(() => makePlan(route, settings), [route, settings]);
  const [day, setDate] = useDay(route);
  const start = parseClock(settings.start);
  useTitle(`${route.name} | HikeIQ`);
  useEffect(() => setRange(null), [route.points]);

  const run = async (name: string, job: () => Promise<void>) => {
    setWorking(name);
    setProblem(null);
    try {
      await job();
    } catch (error) {
      setProblem(error instanceof ServiceError ? error.message : 'That did not work. Try again.');
    } finally {
      setWorking(null);
    }
  };
  const openNew = (make: () => Promise<Analysis>) => async () =>
    navigate(`/route/${(await saveRoute(await make())).id}`);
  const icon = (name: string, Icon: typeof Repeat2) =>
    working === name ? <LoaderCircle className="spin" /> : <Icon />;

  return (
    <>
      <main id="main" className="route">
        <div className="route__panel">
          <header className="route__head">
            <Title route={route} saved={saved} onChange={onChange} />
            <p>
              {route.place
                ? `${route.place}, ${shapeName[route.summary.shape].toLowerCase()}`
                : shapeName[route.summary.shape]}
            </p>
            <Sign route={route} plan={plan} units={units} />
            <p className="route__sub">Walking time {PACE_TEXT[pickPace(route, settings.pace)]}, breaks not counted.</p>
          </header>
          <div className="route__scroll">
            <Facts route={route} units={units} />
            <Notices route={route} units={units} />
            <DayPlan route={route} plan={plan} day={day} onDate={setDate} />
            <Climbs route={route} units={units} range={range} onRange={setRange} plan={plan} />
            <Effort route={route} />
            <Steepness route={route} units={units} />
            <FoodAndWater route={route} plan={plan} />

            <section className="block" aria-labelledby="change">
              <h2 id="change">Change the route</h2>
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  disabled={!!working}
                  onClick={() =>
                    run(
                      'reverse',
                      openNew(() => reversed(route)),
                    )
                  }
                >
                  {icon('reverse', ArrowLeftRight)} Walk it in reverse
                </button>
                {route.summary.shape === 'one-way' && (
                  <button
                    type="button"
                    className="btn"
                    disabled={!!working}
                    onClick={() =>
                      run(
                        'back',
                        openNew(() => thereAndBack(route)),
                      )
                    }
                  >
                    {icon('back', Repeat2)} Add the way back
                  </button>
                )}
              </div>
              {saved?.file && route.elevation.recorded && (
                <Segments
                  name="heights"
                  legend="Heights come from"
                  value={route.elevation.source}
                  options={[
                    ['file', 'Your file'],
                    ['model', 'Copernicus model'],
                  ]}
                  onChange={(source) =>
                    run('heights', async () => {
                      const fresh = await analyseFile(saved.file!, source);
                      // The visitor may have renamed the route since it was read.
                      onChange(await saveRoute({ ...fresh, name: route.name }, saved.file, saved.id));
                    })
                  }
                />
              )}
              {!route.elevation.recorded && (
                <p className="note">Heights come from the Copernicus 30 m elevation model.</p>
              )}
              <div role="alert">{problem && <p className="problem">{problem}</p>}</div>
            </section>

            <section className="block" aria-labelledby="take">
              <h2 id="take">Take it with you</h2>
              <div className="row">
                <button type="button" className="btn" onClick={() => window.print()}>
                  <Printer /> Print route card
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => download(fileName(route, 'gpx'), toGpx(route), 'application/gpx+xml')}
                >
                  <Download /> Download GPX
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => download(fileName(route, 'csv'), toCsv(route), 'text/csv')}
                >
                  <FileSpreadsheet /> Download CSV
                </button>
              </div>
              <p className="note">The GPX holds the heights used here and marks the foot and top of each climb.</p>
            </section>
          </div>
        </div>
        <div className="route__view">
          <RouteMap route={route} cursor={cursor} range={range} />
          <Profile
            key={route.elevation.source}
            route={route}
            cursor={cursor}
            range={range}
            onRange={setRange}
            plan={plan}
            start={start}
            units={units}
          />
        </div>
      </main>
      <RouteCard route={route} plan={plan} day={day} start={start} units={units} />
    </>
  );
}

/** The route's name. Your own routes can be renamed, since files often carry a watch's code name. */
function Title({
  route,
  saved,
  onChange,
}: {
  route: Analysis;
  saved?: SavedRoute;
  onChange: (saved: SavedRoute) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!saved || !editing) {
    return (
      <div className="route__title">
        <h1>{route.name}</h1>
        {saved && (
          <button type="button" className="icon-button" aria-label="Rename route" onClick={() => setEditing(true)}>
            <Pencil />
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="route__title">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get('name')).trim();
          if (name) onChange(await saveRoute({ ...route, name }, saved.file, saved.id));
          setEditing(false);
        }}
        onKeyDown={(event) => event.key === 'Escape' && setEditing(false)}
      >
        <input name="name" aria-label="Route name" defaultValue={route.name} maxLength={120} required autoFocus />
        <button type="submit" className="btn">
          Save
        </button>
      </form>
    </div>
  );
}

const PACE_TEXT: Record<Pace, string> = {
  relaxed: 'at a relaxed pace',
  sign: 'at signpost pace',
  brisk: 'at a brisk pace',
  recorded: 'at the recorded pace',
};
