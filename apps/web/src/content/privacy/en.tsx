// Privacy notice (English). Section layout follows docs/design/12-content.md §4; facts follow the running code.
export function PrivacyEn() {
	return (
		<article className="stack">
			<h1>Privacy notice</h1>
			<p>
				<strong>Draft, not yet reviewed by a lawyer.</strong> This is a notice
				for a portfolio demo and does not replace legal advice.
			</p>

			<h2>1. At a glance</h2>
			<p>
				This site is a portfolio demo and collects as little as it can. It does
				not ask for your email and uses no advertising or analytics trackers.
				Entries you post are visible to everyone.
			</p>

			<h2>2. What we collect</h2>
			<p>
				A session cookie tells guests and signed-in users apart. When you sign
				in with GitHub we store your numeric ID, login name, display name, and
				the times you joined and last signed in.
			</p>
			<p>
				We store guestbook entries, the display name on them, and the link
				between an entry and your session or account. Sign-ins and
				administrative actions are kept in an audit log.
			</p>

			<h2>3. What we do not collect</h2>
			<p>
				We do not receive your email address. We use no advertising or analytics
				trackers and no external fonts or scripts.
			</p>
			<p>
				IP addresses are not stored in the database or in access logs. However,
				an IP address may be written to the error log when a request hits a rate
				limit or a server error occurs. Log files are rotated by size, not by
				age.
			</p>

			<h2>4. How long we keep it</h2>
			<p>
				The session cookie is valid for 7 days after its last use. There is no
				automatic deletion yet. Session records on the server, entries,
				processing records and encrypted backups are not removed on a schedule.
			</p>

			<h2>5. Anonymisation</h2>
			<p>
				Old records are not anonymised yet. The link between an entry and its
				session or account remains.
			</p>

			<h2>6. Who can see it</h2>
			<p>Guestbook entries and names are visible to everyone.</p>

			<h2>7. Removal and correction requests</h2>
			<p>
				The site has no way to edit or delete an entry. Please ask through{" "}
				<a href="https://github.com/1985jwlee/portpolio_backend/issues">
					GitHub Issues
				</a>
				. Issues are public, so give only the time and name of the entry and do
				not repeat personal information.
			</p>
			<p>
				We aim to take the entry off the list within 7 days of seeing the
				request. Copies may remain on the server and in backups afterwards.
			</p>

			<h2>8. Third parties</h2>
			<p>
				We use GitHub (when you sign in) and Tailscale (which carries the
				traffic to the server).
			</p>

			<h2>Cookies</h2>
			<div className="table-wrap">
				<table>
					<thead>
						<tr>
							<th scope="col">Cookie</th>
							<th scope="col">Purpose</th>
							<th scope="col">Lifetime</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>__Host-sid</td>
							<td>Session (guest or signed in)</td>
							<td>7 days</td>
						</tr>
						<tr>
							<td>__Secure-oauth</td>
							<td>Sign-in in progress</td>
							<td>10 minutes</td>
						</tr>
						<tr>
							<td>NEXT_LOCALE</td>
							<td>Language choice</td>
							<td>1 year</td>
						</tr>
						<tr>
							<td>theme</td>
							<td>Theme choice</td>
							<td>1 year</td>
						</tr>
						<tr>
							<td>cookie_notice</td>
							<td>Remembers that you closed the cookie notice</td>
							<td>1 year</td>
						</tr>
					</tbody>
				</table>
			</div>

			<h2>9. Change history</h2>
			<p>27 December 2026: first published draft.</p>
		</article>
	);
}
