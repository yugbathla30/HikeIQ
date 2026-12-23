import { Link } from 'wouter';
import { useTitle } from '../lib/useTitle';

export function NotFound({
  title = 'There is no page at this address',
  text = 'The link may be old or mistyped.',
}: {
  title?: string;
  text?: string;
}) {
  useTitle(`${title} | HikeIQ`);
  return (
    <main id="main" className="missing">
      <h1>{title}</h1>
      <p className="lead">{text}</p>
      <Link href="/" className="btn btn--primary">
        See all routes
      </Link>
    </main>
  );
}
