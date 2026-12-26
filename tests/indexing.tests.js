import './compatibility.tests';

import assert from 'assert';
import { Meteor } from 'meteor/meteor';
import { Mongo } from 'meteor/mongo';
import { Random } from 'meteor/random';
import SimpleSchema from "meteor/aldeed:simple-schema";

const test = new Mongo.Collection('test');
test.attachSchema(new SimpleSchema({
  title: {
    type: String,
    label: 'Title',
    max: 200,
    index: 1,
  },
  author: {
    type: String,
    label: 'Author',
  },
  copies: {
    type: Number,
    label: 'Number of copies',
    min: 0,
  },
  lastCheckedOut: {
    type: Date,
    label: 'Last date this book was checked out',
    optional: true,
  },
  summary: {
    type: String,
    label: 'Brief summary',
    optional: true,
    max: 1000,
  },
  isbn: {
    type: String,
    label: 'ISBN',
    optional: true,
    index: 1,
    unique: true,
  },
  field1: {
    type: String,
    optional: true,
  },
  field2: {
    type: String,
    optional: true,
  },
  createdAt: {
    type: Date,
    optional: true,
  },
  updatedAt: {
    type: Date,
    optional: true,
  },
}));

// Meteor 2 resolves client insertAsync with the optimistic Minimongo id.
// Its callback receives the actual server result after the write or rollback.
function insert(fields) {
  const book = { title: 'Ulysses', author: 'James Joyce', copies: 1, ...fields };
  if (Meteor.isClient && !Meteor.isFibersDisabled) {
    return new Promise((resolve, reject) => {
      test.insert(book, (error, id) => (error ? reject(error) : resolve(id)));
    });
  }
  return test.insertAsync(book);
}

async function expectDuplicate(operation, isbn) {
  const error = await operation.catch((reason) => reason);
  assert.ok(error instanceof Error);
  if (Meteor.isClient && error.error === 500) {
    // Meteor sanitizes MongoServerError over DDP. The caller also checks
    // the stored documents after rollback, and the server checks the index.
    assert.strictEqual(error.reason, 'Internal server error');
  } else if (error.message.includes('E11000')) {
    assert.ok(error.message.includes('index: c2_isbn dup key:'));
    assert.ok(error.message.includes(isbn));
  } else {
    assert.strictEqual(error.message, 'ISBN must be unique');
    const errors = test.simpleSchema().namedContext().validationErrors();
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].name, 'isbn');
    assert.strictEqual(errors[0].type, 'notUnique');
  }
}

describe('unique', () => {
  before(async () => {
    if (!Meteor.isServer) return;
    await test.createIndexAsync({ field1: 1, field2: 1 }, { unique: true, sparse: true });
  });

  beforeEach(async () => {
    for (const doc of await test.find().fetchAsync()) {
      await test.removeAsync(doc._id);
    }
  });

  it('insert does not fail if the value is unique', async () => {
    const isbn = Random.id();
    for (const value of [isbn, isbn + 'A']) {
      assert.strictEqual(typeof await insert({ isbn: value }), 'string');
      assert.deepStrictEqual(test.simpleSchema().namedContext().validationErrors(), []);
    }
  });

  it('insert fails if another document already has the same value', async () => {
    const isbn = Random.id();
    const id = await insert({ isbn });
    await expectDuplicate(insert({ isbn }), isbn);
    assert.strictEqual(await test.find({ isbn }).countAsync(), 1);
    assert.strictEqual((await test.findOneAsync({ isbn }))._id, id);
  });

  it('formats the notUnique validation error with the field label', () => {
    const context = test.simpleSchema().newContext();
    context.addValidationErrors([{ name: 'isbn', type: 'notUnique', value: 'duplicate' }]);
    assert.strictEqual(context.keyErrorMessage('isbn'), 'ISBN must be unique');
  });

  it('insert fails on duplicate if there is a unique index from outside collection2', async () => {
    const fields = { field1: Random.id(), field2: Random.id() };
    const id = await insert(fields);
    const error = await insert(fields).catch((reason) => reason);
    assert.ok(error instanceof Error);
    assert.strictEqual(await test.find(fields).countAsync(), 1);
    assert.strictEqual((await test.findOneAsync(fields))._id, id);
    assert.deepStrictEqual(test.simpleSchema().namedContext().validationErrors(), []);
  });

  it('validation without writing does not infer a duplicate', async () => {
    const isbn = Random.id();
    await insert({ isbn });
    const context = test.simpleSchema().namedContext();
    for (const options of [{ modifier: true }, { modifier: true, keys: ['isbn'] }]) {
      await context.validate({ $set: { isbn } }, options);
      assert.deepStrictEqual(context.validationErrors(), []);
    }
  });

  it('allows an update that keeps the same ISBN', async () => {
    const isbn = Random.id();
    const id = await insert({ isbn });
    await test.updateAsync(id, { $set: { isbn } });
    assert.deepStrictEqual(test.simpleSchema().namedContext().validationErrors(), []);
    assert.strictEqual((await test.findOneAsync(id)).isbn, isbn);
  });

  it('rejects an update to another document’s ISBN', async () => {
    const isbn = Random.id();
    const original = Random.id();
    await insert({ isbn });
    const id = await insert({ isbn: original });
    const modifier = { $set: { isbn } };
    const update = Meteor.isClient && !Meteor.isFibersDisabled
      ? new Promise((resolve, reject) => {
        test.update(id, modifier, (error, count) => (error ? reject(error) : resolve(count)));
      })
      : test.updateAsync(id, modifier);
    await expectDuplicate(update, isbn);
    assert.strictEqual((await test.findOneAsync(id)).isbn, original);
  });

  it('properly defines the index for arrays of objects', () => {
    const testCollection = new Mongo.Collection('testCollection');
    // We need to handle arrays of objects specially because the
    // index key must be 'a.b' if, for example, the schema key is 'a.$.b'.
    // Here we make sure that works.
    const testSchema = new SimpleSchema({
      'a': Array,
      'a.$': Object,
      'a.$.b': {
        type: String,
        unique: true,
      },
    });

    assert.doesNotThrow(() => {
      testCollection.attachSchema(testSchema);
    });
  });
});
