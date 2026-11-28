/**
 * 서비스의 얼굴 - 소문자 `home` + 끝의 연두 점. 이미지가 아니라 글자다.
 * 영역은 각자 아이콘과 식별색을 갖고, 서비스는 이 점 하나를 갖는다.
 */
export function Wordmark({ size = 22, as: Tag = 'span' }: { size?: 22 | 36; as?: 'span' | 'h1' }) {
  return (
    <Tag className={`ui-wordmark is-${size}`}>
      home
      <i aria-hidden="true" />
    </Tag>
  );
}
