// Compile the backend first. No database or outgoing email is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const { verificationCodeEmail } = require("../dist/mail/verification-code");
const { EmailVerification } = require("../dist/auth/email-verification.service");
const { UserEntity } = require("../dist/database/entities");

for (const [purpose, subject] of [
  ["signup", /Confirm your PingPingMe email/],
  ["enroll", /Verify your recovery email/],
  ["reset", /Reset your PingPingMe password/],
  ["todo", /Reset your PingPingMe Notes password/],
]) {
  test(`${purpose} email preserves a copyable code in HTML and plain text`, () => {
    const { subject: actual, html, text } = verificationCodeEmail(purpose, "004217", 15);
    assert.match(actual, subject);
    assert.doesNotMatch(actual, /\d{6}/);
    assert.doesNotMatch(html.split("</div>")[0], /004217/);
    assert.match(html, />004217<\/p>/);
    assert.match(text, /\n\n004217\n\n/);
    for (const body of [text, html]) {
      assert.equal(body.match(/004217/g).length, 1);
      assert.match(body, /expires in 15 minutes/);
      assert.match(body, /Never share this code/);
      assert.match(body, /The pingpingme team/);
      if (purpose === "enroll") {
        assert.match(body, /Password recovery/);
        assert.match(body, /Confirm code/);
        assert.match(body, /separate reset code/);
      }
      if (purpose === "reset") {
        assert.match(body, /signed out on all devices/);
        assert.doesNotMatch(body, /deleting/);
      }
      if (purpose === "todo") {
        assert.match(body, /sign-in password will stay the same/);
        assert.match(body, /With a key backup, you keep your locked items/);
        assert.match(body, /confirm before permanently deleting your locked notes/);
      }
    }
  });
}

test("the sender uses the correct reset template and the stored expiry for each password", async () => {
  const user = { id: "sample", active: true, email: "test@example.invalid", passwordHash: "test" };
  let saved;
  const em = {
    findOne: async entity => entity === UserEntity ? user : null,
    query: async () => [{ n: 0 }],
    update: async () => {},
    insert: async (_, row) => { saved = row; },
  };
  const sent = [];
  const service = new EmailVerification(
    { manager: { transaction: run => run(em) } },
    { sendCode: async (...args) => { sent.push(args); return true; } },
  );
  for (const purpose of ["reset", "todo"]) {
    await service.send(user, purpose);
    const [to, subject, text, html, id] = sent.shift();
    assert.equal(to, user.email);
    assert.equal(id, saved.id);
    const code = text.match(/\b\d{6}\b/)[0];
    const minutes = (saved.expiresAt - saved.createdAt) / 60_000;
    assert.equal(minutes, 15);
    assert.deepEqual({ subject, text, html }, verificationCodeEmail(purpose, code, minutes));
  }
});
