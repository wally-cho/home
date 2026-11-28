import { ArticleSkeleton } from '@/components/reading/ArticleSkeleton';

export default function Loading() {
  return <ArticleSkeleton sync groups={[4, 3]} />;
}
