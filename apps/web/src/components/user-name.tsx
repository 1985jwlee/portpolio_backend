/** 사용자가 정한 이름을 그리는 유일한 자리 — 글자 방향이 옆의 글자에 번지지 않게 격리한다. */
export function UserName({ name }: { name: string }) {
	return (
		<span className="user-name">
			<bdi>{name}</bdi>
		</span>
	);
}
