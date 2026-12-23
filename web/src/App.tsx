import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { DropTarget, OpenerProvider } from './components/Opener';
import { TopBar } from './components/TopBar';
import { NotFound } from './pages/NotFound';
import { Start } from './pages/Start';

const RoutePage = lazy(() => import('./pages/RoutePage'));
const Draw = lazy(() => import('./pages/Draw'));
const Compare = lazy(() => import('./pages/Compare'));
const Method = lazy(() => import('./pages/Method'));

/** Shows a way out when a page breaks, where React alone would leave the window blank. */
class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main id="main" className="missing">
        <h1>This page stopped working</h1>
        <p className="lead">Your saved routes are not affected. Reload to carry on.</p>
        <button type="button" className="btn btn--primary" onClick={() => location.reload()}>
          Reload the page
        </button>
      </main>
    );
  }
}

export function App() {
  const [path] = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  return (
    <OpenerProvider>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopBar />
      <DropTarget />
      <Safety key={path}>
        <Suspense fallback={<main id="main" className="page-wait" aria-busy="true" />}>
          <Switch>
            <Route path="/" component={Start} />
            <Route path="/trail/:slug">{({ slug }) => <RoutePage key={slug} slug={slug} />}</Route>
            <Route path="/route/:id">{({ id }) => <RoutePage key={id} id={id} />}</Route>
            <Route path="/draw" component={Draw} />
            <Route path="/compare" component={Compare} />
            <Route path="/method" component={Method} />
            <Route>
              <NotFound />
            </Route>
          </Switch>
        </Suspense>
      </Safety>
    </OpenerProvider>
  );
}
