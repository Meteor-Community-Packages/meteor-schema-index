import { Meteor } from 'meteor/meteor';

import './common';

Collection2.on("schema.attached", (collection, ss) => {
  if (Meteor.settings?.packages?.collection2?.disableIndexing === true) return;

  function ensureIndex(index, name, unique, sparse) {
    Meteor.startup(() => {
      return collection.createIndexAsync(index, {
        // background: true,
        name,
        unique,
        sparse,
      });
    });
  }

  function dropIndex(indexName) {
    Meteor.startup(async () => {
      try {
        await collection.dropIndexAsync(indexName);
      } catch (err) {
        // NamespaceNotFound and IndexNotFound both mean the index is absent.
        if (err.code !== 26 && err.code !== 27) throw err;
      }
    });
  }

  const propName = ss.version >= 2 ? "mergedSchema" : "schema";
  // Collection2 5 also emits this event for non-SimpleSchema adapters.
  if (typeof ss[propName] !== "function") return;

  // Loop over fields definitions and ensure collection indexes (server side only)
  const schema = ss[propName]();
  Object.keys(schema).forEach((fieldName) => {
    const definition = schema[fieldName];
    if ("index" in definition || definition.unique === true) {
      const index = {};
      // If they specified `unique: true` but not `index`,
      // we assume `index: 1` to set up the unique index in mongo
      let indexValue;
      if ("index" in definition) {
        indexValue = definition.index;
        if (indexValue === true) indexValue = 1;
      } else {
        indexValue = 1;
      }

      const indexName = `c2_${fieldName}`;
      // In the index object, we want object array keys without the ".$" piece
      const idxFieldName = fieldName.replace(/\.\$\./g, ".");
      index[idxFieldName] = indexValue;
      const unique =
        !!definition.unique && (indexValue === 1 || indexValue === -1);
      let sparse = definition.sparse || false;

      // If unique and optional, force sparse to prevent errors
      if (!sparse && unique && definition.optional) sparse = true;

      if (indexValue === false) {
        dropIndex(indexName);
      } else {
        ensureIndex(index, indexName, unique, sparse);
      }
    }
  });
});
