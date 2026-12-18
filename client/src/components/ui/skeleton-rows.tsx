import { SectionLoading } from '../loading/SectionLoading';

export function SkeletonRows(_props: { rows?: number; cols?: number }) {
  return <SectionLoading label="Loading records" />;
}
